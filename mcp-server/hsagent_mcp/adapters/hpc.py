from __future__ import annotations

import os
import shlex
import subprocess
import tempfile
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional

from ssh_utils import (
    SSHConnectionPool,
    control_master_available,
    download_file,
    download_file_via_control_master,
    execute_ssh_command,
    execute_ssh_command_via_control_master,
    get_control_path,
    is_control_master_active,
    upload_file,
    upload_file_via_control_master,
)

from hsagent_mcp.config import HPCConfig


@dataclass
class ConnectionStatus:
    connected: bool = False
    last_connection_time: Optional[str] = None
    error_message: Optional[str] = None


class HPCAdapter:
    def __init__(self, config: HPCConfig):
        self.config = config
        self.pool = SSHConnectionPool(max_connections=10)
        self.pool.start_heartbeat(interval=30)
        self.connection_status = ConnectionStatus()

    def validate(self) -> Optional[str]:
        if not self.config.is_configured():
            return "HPC connection is not configured. Call connect_to_hpc first."
        return None

    def update_config(
        self,
        *,
        host: str,
        username: str,
        port: int,
        password: str = "",
        verification_code: str = "",
    ) -> None:
        self.config.update(
            host=host,
            username=username,
            port=port,
            password=password,
            verification_code=verification_code,
        )

    def control_path(self) -> Optional[str]:
        if not self.config.is_configured():
            return None
        return get_control_path(self.config.host, self.config.port, self.config.username)

    def control_master_ready(self) -> bool:
        if not self.config.is_configured():
            return False
        return control_master_available(self.config.host, self.config.port, self.config.username)

    def get_connection(self, verification_code: Optional[str] = None):
        return self.pool.get_connection(
            host=self.config.host,
            username=self.config.username,
            password=self.config.password,
            port=self.config.port,
            verification_code=verification_code or self.config.verification_code,
        )

    def connect(
        self,
        *,
        host: str,
        username: str,
        port: int = 22,
        password: str = "",
        verification_code: str = "",
    ) -> Dict[str, object]:
        self.update_config(
            host=host,
            username=username,
            port=port,
            password=password,
            verification_code=verification_code,
        )

        control_path = get_control_path(host, port, username)
        if is_control_master_active(control_path):
            result = subprocess.run(
                ["ssh", "-S", control_path, "-p", str(port), f"{username}@{host}", "echo", "ok"],
                capture_output=True,
                text=True,
                timeout=10,
            )
            if result.returncode == 0:
                self.connection_status = ConnectionStatus(True, datetime.now().isoformat(), None)
                return {
                    "host": host,
                    "username": username,
                    "port": port,
                    "connection_type": "ControlMaster",
                    "control_path": control_path,
                }

        if not password or not verification_code:
            raise RuntimeError(
                "ControlMaster is not ready. Run setup_ssh_session.sh first or provide password and verification_code."
            )

        client = self.get_connection(verification_code=verification_code)
        result = execute_ssh_command(client, "echo Connection test successful")
        if not result["success"]:
            raise RuntimeError(result["stderr"] or "Connection test failed")

        self.connection_status = ConnectionStatus(True, datetime.now().isoformat(), None)
        return {
            "host": host,
            "username": username,
            "port": port,
            "connection_type": "paramiko",
            "warning": "Connected without ControlMaster. This is valid fallback, not the preferred production path.",
        }

    def execute(self, command: str, timeout: int = 30) -> Dict[str, object]:
        validation_error = self.validate()
        if validation_error:
            return {"success": False, "exit_code": 1, "stdout": "", "stderr": validation_error}

        if self.control_master_ready():
            return execute_ssh_command_via_control_master(
                self.config.host,
                self.config.username,
                self.config.port,
                command,
                timeout=timeout,
            )

        client = self.get_connection()
        return execute_ssh_command(client, command, timeout=timeout)

    def upload(self, local_path: str, remote_path: str) -> Dict[str, object]:
        validation_error = self.validate()
        if validation_error:
            return {"success": False, "error": validation_error}

        if self.control_master_ready():
            return upload_file_via_control_master(
                self.config.host,
                self.config.username,
                self.config.port,
                local_path,
                remote_path,
            )

        client = self.get_connection()
        return upload_file(client, local_path, remote_path)

    def download(self, remote_path: str, local_path: str) -> Dict[str, object]:
        validation_error = self.validate()
        if validation_error:
            return {"success": False, "error": validation_error}

        if self.control_master_ready():
            return download_file_via_control_master(
                self.config.host,
                self.config.username,
                self.config.port,
                remote_path,
                local_path,
            )

        client = self.get_connection()
        return download_file(client, remote_path, local_path)

    def pick_partition(self, sinfo_output: str) -> Optional[str]:
        candidates: List[str] = []
        fallback: List[str] = []
        for raw_line in sinfo_output.splitlines():
            line = raw_line.strip()
            if not line or line.lower().startswith("partition"):
                continue
            parts = line.split()
            if len(parts) < 5:
                continue
            partition = parts[0].rstrip("*")
            state = parts[4].lower()
            if state not in {"idle", "mix", "alloc", "up"}:
                continue
            fallback.append(partition)
            if partition.lower() in {"test", "debug"}:
                candidates.append(partition)
        if candidates:
            return candidates[0]
        return fallback[0] if fallback else None

    def submit_job(
        self,
        *,
        source_file: str,
        remote_workdir: str,
        partition: str = "",
        job_name: str = "hsagent_job",
        ntasks: int = 1,
        time_limit: str = "00:05:00",
        mode: str = "test",
        nodes: int = 1,
        qos: str = "",
    ) -> Dict[str, object]:
        if mode not in {"test", "production"}:
            raise ValueError("mode only supports 'test' or 'production'")
        validation_error = self.validate()
        if validation_error:
            raise RuntimeError(validation_error)
        if not Path(source_file).exists():
            raise FileNotFoundError(f"Local source file not found: {source_file}")
        if not self.control_master_ready():
            raise RuntimeError(
                "ControlMaster is not ready. Run workspace/setup_ssh_session.sh before submitting real jobs."
            )

        workflow_log: List[str] = [f"ControlMaster ready: {self.control_path()}"]
        mkdir_result = self.execute(f"mkdir -p {shlex.quote(remote_workdir)}")
        if not mkdir_result["success"]:
            raise RuntimeError(f"Failed to create remote directory: {mkdir_result['stderr']}")
        workflow_log.append(f"Prepared remote workdir: {remote_workdir}")

        remote_source = f"{remote_workdir.rstrip('/')}/{Path(source_file).name}"
        upload_result = self.upload(source_file, remote_source)
        if not upload_result.get("success"):
            raise RuntimeError(str(upload_result.get("error", "Upload failed")))
        workflow_log.append(f"Uploaded source: {remote_source}")

        sinfo_result = self.execute("sinfo")
        if not sinfo_result["success"]:
            raise RuntimeError(f"Failed to query partitions: {sinfo_result['stderr']}")
        resolved_partition = partition or self.pick_partition(str(sinfo_result["stdout"]))
        if not resolved_partition:
            raise RuntimeError("No usable Slurm partition found. Set partition explicitly.")
        workflow_log.append(f"Selected partition: {resolved_partition}")

        binary_name = Path(source_file).stem or "a.out"
        script_content = self._build_job_script(
            source_name=Path(source_file).name,
            binary_name=binary_name,
            partition=resolved_partition,
            ntasks=ntasks,
            time_limit=time_limit,
            job_name=job_name,
            mode=mode,
            nodes=nodes,
            qos=qos,
        )

        script_name = "run_job.sh" if mode == "production" else "test_job.sh"
        with tempfile.NamedTemporaryFile("w", delete=False, suffix=".sh", encoding="utf-8") as handle:
            handle.write(script_content)
            local_script = handle.name
        try:
            remote_script = f"{remote_workdir.rstrip('/')}/{script_name}"
            script_upload = self.upload(local_script, remote_script)
        finally:
            try:
                os.unlink(local_script)
            except OSError:
                pass

        if not script_upload.get("success"):
            raise RuntimeError(str(script_upload.get("error", "Job script upload failed")))
        workflow_log.append(f"Uploaded job script: {remote_script}")

        submit_result = self.execute(f"cd {shlex.quote(remote_workdir)} && sbatch {shlex.quote(script_name)}")
        if not submit_result["success"]:
            raise RuntimeError(f"Job submit failed: {submit_result['stderr']}")

        stdout = str(submit_result["stdout"]).strip()
        job_id = self.parse_job_id(stdout)
        workflow_log.append(f"Submitted job: {stdout}")
        return {
            "job_id": job_id,
            "partition": resolved_partition,
            "remote_workdir": remote_workdir,
            "remote_source": remote_source,
            "remote_script": remote_script,
            "mode": mode,
            "workflow_log": workflow_log,
            "raw_submit_output": stdout,
        }

    def get_job_status(self, job_id: str) -> Dict[str, object]:
        result = self.execute(f"scontrol show job {shlex.quote(job_id)}")
        if not result["success"]:
            return {"job_id": job_id, "status": "NOT_FOUND", "details": result["stderr"]}
        details = str(result["stdout"])
        status = "UNKNOWN"
        runtime = "N/A"
        for line in details.splitlines():
            if "JobState=" in line:
                status = line.split("JobState=")[1].split()[0]
            if "RunTime=" in line:
                runtime = line.split("RunTime=")[1].split()[0]
        return {"job_id": job_id, "status": status, "runtime": runtime, "details": details}

    def get_queue_status(self) -> Dict[str, object]:
        result = self.execute("squeue -o '%i|%j|%u|%T|%M|%l|%D|%C' --noheader")
        if not result["success"]:
            return {"total_jobs": 0, "running_jobs": 0, "pending_jobs": 0, "jobs": [], "error": result["stderr"]}
        jobs = []
        running = 0
        pending = 0
        for line in str(result["stdout"]).splitlines():
            if not line.strip():
                continue
            parts = line.split("|")
            if len(parts) < 8:
                continue
            job = {
                "job_id": parts[0],
                "name": parts[1],
                "user": parts[2],
                "state": parts[3],
                "time": parts[4],
                "time_limit": parts[5],
                "nodes": parts[6],
                "cpus": parts[7],
            }
            jobs.append(job)
            if job["state"] == "RUNNING":
                running += 1
            elif job["state"] == "PENDING":
                pending += 1
        return {
            "total_jobs": len(jobs),
            "running_jobs": running,
            "pending_jobs": pending,
            "jobs": jobs,
            "generated_at": datetime.now().isoformat(),
        }

    def get_node_status(self) -> List[Dict[str, object]]:
        result = self.execute("sinfo -N -o '%N|%C|%m|%e|%T' --noheader")
        if not result["success"]:
            return []
        nodes = []
        for line in str(result["stdout"]).splitlines():
            if not line.strip():
                continue
            parts = line.split("|")
            if len(parts) < 5:
                continue
            cpu_parts = parts[1].split("/")
            nodes.append(
                {
                    "name": parts[0],
                    "cpus_allocated": int(cpu_parts[0]) if len(cpu_parts) > 0 and cpu_parts[0].isdigit() else 0,
                    "cpus_idle": int(cpu_parts[1]) if len(cpu_parts) > 1 and cpu_parts[1].isdigit() else 0,
                    "cpus_other": int(cpu_parts[2]) if len(cpu_parts) > 2 and cpu_parts[2].isdigit() else 0,
                    "cpus_total": int(cpu_parts[3]) if len(cpu_parts) > 3 and cpu_parts[3].isdigit() else 0,
                    "memory_mb": int(parts[2]) if parts[2].isdigit() else 0,
                    "free_memory_mb": int(parts[3]) if parts[3].isdigit() else 0,
                    "state": parts[4],
                    "timestamp": datetime.now().isoformat(),
                }
            )
        return nodes

    def get_alerts(self) -> List[Dict[str, object]]:
        alerts: List[Dict[str, object]] = []
        for node in self.get_node_status():
            total = int(node["cpus_total"])
            allocated = int(node["cpus_allocated"])
            if total > 0:
                cpu_usage = allocated / total * 100
                if cpu_usage > 90:
                    alerts.append(
                        {
                            "level": "warning",
                            "type": "high_cpu_usage",
                            "node": node["name"],
                            "message": f"Node {node['name']} CPU usage is {cpu_usage:.1f}%",
                        }
                    )
            memory_mb = int(node["memory_mb"])
            free_memory_mb = int(node["free_memory_mb"])
            if memory_mb > 0:
                mem_usage = (memory_mb - free_memory_mb) / memory_mb * 100
                if mem_usage > 90:
                    alerts.append(
                        {
                            "level": "warning",
                            "type": "high_memory_usage",
                            "node": node["name"],
                            "message": f"Node {node['name']} memory usage is {mem_usage:.1f}%",
                        }
                    )
            if str(node["state"]).lower() not in {"idle", "alloc", "mix"}:
                alerts.append(
                    {
                        "level": "error",
                        "type": "node_state",
                        "node": node["name"],
                        "message": f"Node {node['name']} is in state {node['state']}",
                    }
                )
        queue = self.get_queue_status()
        if int(queue.get("pending_jobs", 0)) > 10:
            alerts.append(
                {
                    "level": "info",
                    "type": "queue_backlog",
                    "message": f"There are {queue['pending_jobs']} pending jobs in queue.",
                }
            )
        return alerts

    def get_performance_report(self) -> Dict[str, object]:
        nodes = self.get_node_status()
        queue = self.get_queue_status()
        total_cpus = sum(int(node["cpus_total"]) for node in nodes)
        allocated_cpus = sum(int(node["cpus_allocated"]) for node in nodes)
        total_memory = sum(int(node["memory_mb"]) for node in nodes)
        used_memory = sum(int(node["memory_mb"]) - int(node["free_memory_mb"]) for node in nodes)
        return {
            "cluster_overview": {
                "total_nodes": len(nodes),
                "active_nodes": sum(1 for node in nodes if str(node["state"]).lower() in {"idle", "alloc", "mix"}),
                "total_cpus": total_cpus,
                "cpu_utilization": (allocated_cpus / total_cpus * 100) if total_cpus else 0,
                "total_memory_gb": total_memory / 1024 if total_memory else 0,
                "memory_utilization": (used_memory / total_memory * 100) if total_memory else 0,
            },
            "job_statistics": {
                "total_jobs": queue.get("total_jobs", 0),
                "running_jobs": queue.get("running_jobs", 0),
                "pending_jobs": queue.get("pending_jobs", 0),
            },
            "generated_at": datetime.now().isoformat(),
        }

    def read_job_log(self, remote_workdir: str, job_id: str, prefix: str = "test") -> Dict[str, object]:
        result = self.execute(f"cd {shlex.quote(remote_workdir)} && cat {prefix}-{shlex.quote(job_id)}.log")
        log_path = f"{remote_workdir.rstrip('/')}/{prefix}-{job_id}.log"
        if result["success"]:
            return {"success": True, "log_path": log_path, "content": result["stdout"]}
        return {"success": False, "log_path": log_path, "error": result["stderr"]}

    @staticmethod
    def parse_job_id(stdout: str) -> Optional[str]:
        for line in stdout.splitlines():
            line = line.strip()
            if line.startswith("Submitted batch job "):
                return line.split()[-1]
        return None

    @staticmethod
    def _build_job_script(
        *,
        source_name: str,
        binary_name: str,
        partition: str,
        ntasks: int,
        time_limit: str,
        job_name: str,
        mode: str,
        nodes: int,
        qos: str,
    ) -> str:
        lines = [
            "#!/bin/bash",
            f"#SBATCH -J {job_name}",
            f"#SBATCH -o {'prod' if mode == 'production' else 'test'}-%j.log",
            f"#SBATCH -p {partition}",
            f"#SBATCH -N {nodes}",
            f"#SBATCH -n {ntasks}",
            f"#SBATCH --time={time_limit}",
        ]
        if qos:
            lines.append(f"#SBATCH --qos={qos}")
        lines.extend(
            [
                "",
                'cd "$SLURM_SUBMIT_DIR"',
                ". /etc/profile.d/modules.sh 2>/dev/null || true",
                "module purge || true",
                f"gcc -fopenmp {shlex.quote(source_name)} -o {shlex.quote(binary_name)}",
                f"export OMP_NUM_THREADS={ntasks}",
                f"./{shlex.quote(binary_name)}",
                "",
            ]
        )
        return "\n".join(lines)
