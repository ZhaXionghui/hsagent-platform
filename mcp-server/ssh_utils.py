"""
SSH连接管理工具
提供连接池、自动重连、密钥管理等功能
"""
import paramiko
import time
import os
import stat
import subprocess
from typing import Optional, Dict
from threading import Lock, Thread
import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def otp_callback(title, instructions, prompt, lang, length):
    """
    处理二次验证的回调函数
    
    Args:
        title: 验证标题
        instructions: 验证说明
        prompt: 提示信息
        lang: 语言
        length: 验证码长度
        
    Returns:
        用户输入的验证码
    """
    # 这里会通过环境变量获取验证码
    import os
    verification_code = os.getenv('HPC_VERIFICATION_CODE', '')
    if verification_code:
        logger.info("使用环境变量中的验证码进行二次验证")
        return verification_code
    else:
        logger.error("未设置HPC_VERIFICATION_CODE环境变量")
        raise ValueError("需要设置HPC_VERIFICATION_CODE环境变量以进行二次验证")


class SSHConnectionPool:
    """SSH连接池，支持连接复用和ControlMaster技术"""
    
    def __init__(self, max_connections: int = 5):
        self.max_connections = max_connections
        self.connections: Dict[str, paramiko.SSHClient] = {}
        self.lock = Lock()
        self.connection_times: Dict[str, float] = {}
        self.max_idle_time = 300  # 5分钟空闲超时
        self.control_master_enabled = True  # 启用ControlMaster技术
        
    def get_connection(
        self,
        host: str,
        username: str,
        password: Optional[str] = None,
        key_filename: Optional[str] = None,
        port: int = 22,
        verification_code: Optional[str] = None
    ) -> paramiko.SSHClient:
        """
        获取SSH连接，支持连接复用和ControlMaster技术
        
        Args:
            host: 主机地址
            username: 用户名
            password: 密码（可选）
            key_filename: 私钥文件路径（可选）
            port: SSH端口
            verification_code: 二次验证码（可选）
            
        Returns:
            SSH客户端连接
        """
        conn_key = f"{username}@{host}:{port}"
        
        with self.lock:
            # 检查是否有可用连接
            if conn_key in self.connections:
                client = self.connections[conn_key]
                # 检查连接是否仍然有效
                if self._is_connection_alive(client):
                    logger.info(f"复用现有连接: {conn_key}")
                    self.connection_times[conn_key] = time.time()
                    return client
                else:
                    logger.warning(f"连接已失效，重新建立: {conn_key}")
                    self._close_connection(conn_key)
            
            # 检查是否存在ControlMaster连接
            if self.control_master_enabled:
                control_path = get_control_path(host, port, username)
                if is_control_master_active(control_path):
                    logger.info(f"检测到ControlMaster连接: {control_path}")
                    # ControlMaster存在时，仍使用paramiko连接（用于SFTP）
                    try:
                        client = self._create_connection(host, username, password, key_filename, port, verification_code)
                        self.connections[conn_key] = client
                        self.connection_times[conn_key] = time.time()
                        logger.info(f"通过ControlMaster环境创建连接: {conn_key}")
                        return client
                    except Exception as e:
                        logger.warning(f"ControlMaster环境连接失败，创建新连接: {e}")
            
            # 创建新连接
            client = self._create_connection(host, username, password, key_filename, port, verification_code)
            self.connections[conn_key] = client
            self.connection_times[conn_key] = time.time()
            
            logger.info(f"创建新连接: {conn_key}")
            return client
    
    def _create_connection(
        self,
        host: str,
        username: str,
        password: Optional[str],
        key_filename: Optional[str],
        port: int,
        verification_code: Optional[str],
        max_retries: int = 3
    ) -> paramiko.SSHClient:
        """创建SSH连接，支持重试和二次验证"""
        client = paramiko.SSHClient()
        client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        
        for attempt in range(max_retries):
            try:
                if key_filename:
                    client.connect(
                        host,
                        port=port,
                        username=username,
                        key_filename=key_filename,
                        timeout=30,
                        look_for_keys=False,
                        allow_agent=False,
                        banner_timeout=30
                    )
                else:
                    # 准备连接参数
                    connect_kwargs = {
                        'hostname': host,
                        'port': port,
                        'username': username,
                        'password': password,
                        'timeout': 30,
                        'look_for_keys': False,
                        'allow_agent': False,
                        'banner_timeout': 30
                    }
                    
                    # 如果提供了验证码，添加回调
                    if verification_code:
                        # 直接使用提供的验证码
                        def custom_callback(title, instructions, prompt, lang, length):
                            logger.info("使用提供的验证码进行二次验证")
                            return verification_code
                        connect_kwargs['otp_callback'] = custom_callback
                    else:
                        # 使用默认回调从环境变量获取
                        connect_kwargs['otp_callback'] = otp_callback
                    
                    client.connect(**connect_kwargs)
                return client
            except paramiko.ssh_exception.SSHException as e:
                logger.error(f"SSH连接失败 (尝试 {attempt + 1}/{max_retries}): {e}")
                if attempt < max_retries - 1:
                    time.sleep(2 ** attempt)  # 指数退避
                else:
                    raise
            except Exception as e:
                logger.error(f"连接失败 (尝试 {attempt + 1}/{max_retries}): {e}")
                if attempt < max_retries - 1:
                    time.sleep(2 ** attempt)  # 指数退避
                else:
                    raise
    
    def _is_connection_alive(self, client: paramiko.SSHClient) -> bool:
        """检查连接是否存活"""
        try:
            transport = client.get_transport()
            if transport is None or not transport.is_active():
                return False
            # 发送心跳包
            transport.send_ignore()
            return True
        except Exception:
            return False
    
    def _close_connection(self, conn_key: str):
        """关闭指定连接"""
        if conn_key in self.connections:
            try:
                self.connections[conn_key].close()
            except Exception as e:
                logger.error(f"关闭连接失败: {e}")
            finally:
                del self.connections[conn_key]
                if conn_key in self.connection_times:
                    del self.connection_times[conn_key]
    
    def cleanup_idle_connections(self):
        """清理空闲连接"""
        current_time = time.time()
        with self.lock:
            idle_connections = [
                key for key, last_time in self.connection_times.items()
                if current_time - last_time > self.max_idle_time
            ]
            for key in idle_connections:
                logger.info(f"清理空闲连接: {key}")
                self._close_connection(key)
    
    def close_all(self):
        """关闭所有连接"""
        with self.lock:
            for conn_key in list(self.connections.keys()):
                self._close_connection(conn_key)
    
    def start_heartbeat(self, interval: int = 60):
        """
        启动心跳线程，定期检查连接状态
        
        Args:
            interval: 心跳间隔（秒）
        """
        def heartbeat():
            while True:
                time.sleep(interval)
                self._check_all_connections()
        
        thread = Thread(target=heartbeat, daemon=True)
        thread.start()
        logger.info(f"心跳线程已启动，间隔: {interval}秒")
    
    def _check_all_connections(self):
        """检查所有连接状态"""
        with self.lock:
            for conn_key in list(self.connections.keys()):
                client = self.connections[conn_key]
                if not self._is_connection_alive(client):
                    logger.warning(f"连接已失效，清理: {conn_key}")
                    self._close_connection(conn_key)
                else:
                    # 发送心跳包保持连接活跃
                    try:
                        transport = client.get_transport()
                        if transport:
                            transport.send_ignore()
                    except Exception as e:
                        logger.error(f"发送心跳失败: {e}")
                        self._close_connection(conn_key)
            
            # 清理空闲连接
            self.cleanup_idle_connections()


def _sanitize_control_path_component(value: str) -> str:
    """对ControlPath组件进行简单清洗，避免非法路径字符"""
    return value.replace("/", "_").replace(":", "_")


def get_control_path(host: str, port: int, username: str) -> str:
    """获取ControlMaster socket路径"""
    safe_host = _sanitize_control_path_component(host)
    safe_user = _sanitize_control_path_component(username)
    return os.path.expanduser(f"~/.ssh/control_{safe_host}_{port}_{safe_user}")


def is_control_master_active(control_path: str) -> bool:
    """检查ControlMaster socket是否存在且为socket文件"""
    if not os.path.exists(control_path):
        return False
    try:
        return stat.S_ISSOCK(os.stat(control_path).st_mode)
    except Exception:
        return False


def control_master_available(host: str, port: int, username: str) -> bool:
    """检查指定连接的ControlMaster是否就绪"""
    control_path = get_control_path(host, port, username)
    return is_control_master_active(control_path)


def execute_ssh_command_via_control_master(
    host: str,
    username: str,
    port: int,
    command: str,
    timeout: int = 30
) -> Dict[str, any]:
    """通过ControlMaster socket执行命令"""
    control_path = get_control_path(host, port, username)
    if not is_control_master_active(control_path):
        return {
            "success": False,
            "exit_code": 255,
            "stdout": "",
            "stderr": "ControlMaster连接未建立，请先执行setup_ssh_session"
        }

    ssh_command = [
        "ssh",
        "-S",
        control_path,
        "-p",
        str(port),
        f"{username}@{host}",
        command
    ]

    try:
        result = subprocess.run(
            ssh_command,
            capture_output=True,
            text=True,
            timeout=timeout
        )
        return {
            "success": result.returncode == 0,
            "exit_code": result.returncode,
            "stdout": result.stdout.strip(),
            "stderr": result.stderr.strip()
        }
    except subprocess.TimeoutExpired:
        return {
            "success": False,
            "exit_code": 124,
            "stdout": "",
            "stderr": "命令执行超时"
        }
    except Exception as e:
        return {
            "success": False,
            "exit_code": -1,
            "stdout": "",
            "stderr": str(e)
        }


def upload_file_via_control_master(
    host: str,
    username: str,
    port: int,
    local_path: str,
    remote_path: str
) -> Dict[str, any]:
    """通过ControlMaster socket上传文件"""
    control_path = get_control_path(host, port, username)
    if not is_control_master_active(control_path):
        return {
            "success": False,
            "error": "ControlMaster连接未建立，请先执行setup_ssh_session"
        }

    scp_command = [
        "scp",
        "-o",
        f"ControlPath={control_path}",
        "-P",
        str(port),
        local_path,
        f"{username}@{host}:{remote_path}"
    ]

    try:
        result = subprocess.run(
            scp_command,
            capture_output=True,
            text=True
        )
        if result.returncode == 0:
            return {
                "success": True,
                "message": f"文件已上传到 {remote_path}"
            }
        return {
            "success": False,
            "error": result.stderr.strip() or "文件上传失败"
        }
    except Exception as e:
        return {
            "success": False,
            "error": str(e)
        }


def download_file_via_control_master(
    host: str,
    username: str,
    port: int,
    remote_path: str,
    local_path: str
) -> Dict[str, any]:
    """通过ControlMaster socket下载文件"""
    control_path = get_control_path(host, port, username)
    if not is_control_master_active(control_path):
        return {
            "success": False,
            "error": "ControlMaster连接未建立，请先执行setup_ssh_session"
        }

    scp_command = [
        "scp",
        "-o",
        f"ControlPath={control_path}",
        "-P",
        str(port),
        f"{username}@{host}:{remote_path}",
        local_path
    ]

    try:
        result = subprocess.run(
            scp_command,
            capture_output=True,
            text=True
        )
        if result.returncode == 0:
            return {
                "success": True,
                "message": f"文件已下载到 {local_path}"
            }
        return {
            "success": False,
            "error": result.stderr.strip() or "文件下载失败"
        }
    except Exception as e:
        return {
            "success": False,
            "error": str(e)
        }


def execute_ssh_command(
    client: paramiko.SSHClient,
    command: str,
    timeout: int = 30
) -> Dict[str, any]:
    """
    执行SSH命令并返回结果
    
    Args:
        client: SSH客户端
        command: 要执行的命令
        timeout: 超时时间（秒）
        
    Returns:
        包含stdout, stderr, exit_code的字典
    """
    try:
        stdin, stdout, stderr = client.exec_command(command, timeout=timeout)
        exit_code = stdout.channel.recv_exit_status()
        
        return {
            "success": exit_code == 0,
            "exit_code": exit_code,
            "stdout": stdout.read().decode('utf-8', errors='ignore').strip(),
            "stderr": stderr.read().decode('utf-8', errors='ignore').strip()
        }
    except Exception as e:
        logger.error(f"命令执行失败: {e}")
        return {
            "success": False,
            "exit_code": -1,
            "stdout": "",
            "stderr": str(e)
        }


def upload_file(
    client: paramiko.SSHClient,
    local_path: str,
    remote_path: str
) -> Dict[str, any]:
    """
    上传文件到远程服务器
    
    Args:
        client: SSH客户端
        local_path: 本地文件路径
        remote_path: 远程文件路径
        
    Returns:
        上传结果
    """
    try:
        sftp = client.open_sftp()
        sftp.put(local_path, remote_path)
        sftp.close()
        
        logger.info(f"文件上传成功: {local_path} -> {remote_path}")
        return {
            "success": True,
            "message": f"文件已上传到 {remote_path}"
        }
    except Exception as e:
        logger.error(f"文件上传失败: {e}")
        return {
            "success": False,
            "error": str(e)
        }


def download_file(
    client: paramiko.SSHClient,
    remote_path: str,
    local_path: str
) -> Dict[str, any]:
    """
    从远程服务器下载文件
    
    Args:
        client: SSH客户端
        remote_path: 远程文件路径
        local_path: 本地文件路径
        
    Returns:
        下载结果
    """
    try:
        sftp = client.open_sftp()
        sftp.get(remote_path, local_path)
        sftp.close()
        
        logger.info(f"文件下载成功: {remote_path} -> {local_path}")
        return {
            "success": True,
            "message": f"文件已下载到 {local_path}"
        }
    except Exception as e:
        logger.error(f"文件下载失败: {e}")
        return {
            "success": False,
            "error": str(e)
        }
