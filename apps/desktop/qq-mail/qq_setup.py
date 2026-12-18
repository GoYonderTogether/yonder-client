"""Consent state for a future trusted Mac settings surface, not a public tool."""
import re

QQ_HELP = "https://help.mail.qq.com/detail/106/985"

def setup_fields():
    return {
        "title": "连接 QQ 邮箱",
        "fields": [
            {"key": "address", "label": "邮箱地址", "required": True},
            {"key": "label", "label": "账号备注", "required": False},
            {"key": "authorization_code", "label": "QQ 邮箱授权码", "required": True,
             "input": "mac_secure_field", "available_after_consent": True},
        ],
        "permission_summary": "连接后可查阅近期收件和正文片段，在本机起草。不会移动或发送邮件。",
        "provider_disclosure": "QQ 的客户端授权码可能支持收发；当前连接器只用它收信。",
        "official_help": QQ_HELP,
        "confirm": "继续连接",
        "cancel": "取消",
    }

class QQSetup:
    """One transient account setup. Only the trusted settings screen may call mutations."""
    def __init__(self, providers, verify_on_mac, remove_local_credential):
        self.providers = providers
        self.verify_on_mac = verify_on_mac
        self.remove_local_credential = remove_local_credential
        self.state, self.account, self.label = "review", None, ""

    def accept(self, account, label=""):
        if self.state != "review" or account.id in self.providers:
            raise ValueError("该账号不能开始连接")
        if not re.fullmatch(r"[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+", account.address):
            raise ValueError("请输入完整邮箱地址")
        self.account, self.label, self.state = account, label.strip(), "awaiting_secure_input"
        return self.status()

    def cancel(self):
        if self.state not in {"review", "awaiting_secure_input", "rejected", "unreachable"}:
            raise ValueError("请使用断开连接")
        self.state, self.account, self.label = "cancelled", None, ""
        return self.status()

    def verify(self):
        if self.state not in {"awaiting_secure_input", "rejected", "unreachable"}:
            raise ValueError("须通过本机设置确认后验证")
        try:
            provider = self.verify_on_mac(self.account)
        except PermissionError:
            self.state = "rejected"
        except (OSError, TimeoutError):
            self.state = "unreachable"
        else:
            if provider.account != self.account:
                self.state = "rejected"
                provider.close()
            elif self.account.id not in self.providers:
                self.providers[self.account.id] = provider
                self.state = "connected_read_only"
            else:
                provider.close()
                raise ValueError("该账号已连接")
        return self.status()

    def disconnect(self):
        if self.state not in {"connected_read_only", "cleanup_pending"}:
            raise ValueError("该账号未连接")
        provider = self.providers.pop(self.account.id, None)
        self.state = "cleanup_pending"
        try:
            if provider is not None:
                try:
                    provider.close()
                finally:
                    self.remove_local_credential(self.account)
            else:
                self.remove_local_credential(self.account)
        except OSError:
            return self.status()
        self.state = "disconnected"
        return self.status()

    def status(self):
        text = {
            "review": "未授权",
            "awaiting_secure_input": "等待在此 Mac 输入 QQ 邮箱授权码",
            "cancelled": "已取消，没有连接邮箱",
            "rejected": "QQ 邮箱未通过验证，请核对邮箱地址、协议状态和授权码",
            "unreachable": "暂时连不上 QQ 邮箱，请重试",
            "connected_read_only": "已连接 · 只读；只能在本机起草",
            "cleanup_pending": "已停止读取，但本机凭据清理未确认，请重试",
            "disconnected": "已断开此 Mac，QQ 端授权码未代撤销",
        }[self.state]
        return {"state": self.state, "message": text,
                "address": self.account.address if self.account else None,
                "label": self.label, "provider_revoked": False}
