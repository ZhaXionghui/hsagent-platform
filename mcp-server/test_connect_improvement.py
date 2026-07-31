#!/usr/bin/env python3
"""
测试改进后的 connect_to_hpc 函数
演示 ControlMaster 优先连接策略
"""
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import connect_to_hpc, get_connection_status
from ssh_utils import get_control_path, is_control_master_active

def test_control_master_detection():
    """测试 ControlMaster 检测功能"""
    print("=" * 60)
    print("测试 ControlMaster 检测功能")
    print("=" * 60)
    
    # 测试参数
    host = "hpc-login.example.com"
    username = "testuser"
    port = 22
    
    # 检查 ControlMaster 是否存在
    control_path = get_control_path(host, port, username)
    print(f"\nControlMaster 路径: {control_path}")
    
    if is_control_master_active(control_path):
        print("✅ ControlMaster 已建立")
    else:
        print("❌ ControlMaster 未建立")
    
    print("\n" + "=" * 60)
    print("测试 connect_to_hpc 函数（不提供密码和OTP）")
    print("=" * 60)
    
    # 测试不提供密码和OTP的情况
    result = connect_to_hpc(
        host=host,
        username=username,
        port=port
    )
    
    print(f"\n连接结果:")
    print(f"  成功: {result.get('success')}")
    print(f"  消息: {result.get('message')}")
    
    if not result.get('success'):
        print(f"\n  建议命令: {result.get('command')}")
        print(f"  提示: {result.get('hint')}")
    
    print("\n" + "=" * 60)
    print("当前连接状态:")
    print("=" * 60)
    status = get_connection_status()
    print(f"  状态: {status.get('status')}")
    print(f"  ControlMaster 可用: {status.get('control_master', {}).get('available')}")
    
    print("\n" + "=" * 60)
    print("测试完成")
    print("=" * 60)
    print("\n推荐工作流程:")
    print("1. 在终端运行: bash ~/workspace/setup_ssh_session.sh <host> <username> [port]")
    print("2. 按提示输入密码和OTP验证码")
    print("3. 再次调用 connect_to_hpc 函数（无需密码和OTP）")

if __name__ == "__main__":
    test_control_master_detection()
