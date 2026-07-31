from __future__ import annotations

from dataclasses import asdict

from hsagent_mcp.envelope import fail, ok


def register(mcp, adapter, task_store):
    @mcp.tool()
    def submit_hpc_job(
        source_file: str,
        remote_workdir: str = "~/test",
        partition: str = "",
        job_name: str = "hsagent_job",
        ntasks: int = 1,
        time_limit: str = "00:05:00",
        mode: str = "test",
        nodes: int = 1,
        qos: str = "",
    ):
        task = task_store.create(
            task_type="submit_hpc_job",
            status="running",
            summary=f"Submit {mode} job: {job_name}",
            metadata={"source_file": source_file, "remote_workdir": remote_workdir, "mode": mode},
        )
        try:
            result = adapter.submit_job(
                source_file=source_file,
                remote_workdir=remote_workdir,
                partition=partition,
                job_name=job_name,
                ntasks=ntasks,
                time_limit=time_limit,
                mode=mode,
                nodes=nodes,
                qos=qos,
            )
            task_store.update(
                task.task_id,
                status="completed",
                detail="\n".join(result["workflow_log"]),
                metadata={**task.metadata, **result},
            )
            return ok("HPC job submitted successfully.", data={**result, "task_id": task.task_id})
        except Exception as exc:
            task_store.update(task.task_id, status="failed", detail=str(exc))
            return fail("Failed to submit HPC job.", error=str(exc), data={"task_id": task.task_id})

    @mcp.tool()
    def check_job_status(job_id: str):
        data = adapter.get_job_status(job_id)
        if data.get("status") == "NOT_FOUND":
            return fail("Job not found.", error="NOT_FOUND", data=data)
        return ok("Job status fetched.", data=data)

    @mcp.tool()
    def get_queue_status():
        data = adapter.get_queue_status()
        if data.get("error"):
            return fail("Failed to get queue status.", error=str(data["error"]), data=data)
        return ok("Queue status fetched.", data=data)

    @mcp.tool()
    def read_job_log(remote_workdir: str, job_id: str, prefix: str = "test"):
        data = adapter.read_job_log(remote_workdir, job_id, prefix=prefix)
        if data.get("success"):
            return ok("Job log fetched.", data=data)
        return fail("Failed to read job log.", error=str(data.get("error", "")), data=data)

    @mcp.tool()
    def get_task_status(task_id: str):
        task = task_store.get(task_id)
        if not task:
            return fail("Task not found.", error="NOT_FOUND", data={"task_id": task_id})
        return ok("Task status fetched.", data=asdict(task))

    @mcp.tool()
    def list_hpc_tasks(limit: int = 50):
        return ok("Task list fetched.", data={"tasks": [asdict(task) for task in task_store.list(limit=limit)]})
