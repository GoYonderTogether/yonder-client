"""Local mail connector candidate. No credentials, send, or live login at startup."""
from dataclasses import dataclass
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
import imaplib
import json
import sys
import re
import ssl
from qq_setup import setup_fields

QQ_IMAP = "imap.qq.com"
MAX_RECENT = 50

@dataclass(frozen=True)
class Account:
    id: str
    address: str

class QQInbox:
    """Provider adapter; access exists only after an explicit runtime login."""
    def __init__(self, account, session):
        self.account, self.session = account, session

    @classmethod
    def connect(cls, account, credential):
        session = imaplib.IMAP4_SSL(QQ_IMAP, 993, ssl_context=ssl.create_default_context(), timeout=10)
        try:
            session.login(account.address, credential)
        except Exception:
            try:
                session.shutdown()
            except OSError:
                pass
            raise
        return cls(account, session)

    def close(self):
        try:
            self.session.logout()
        except (imaplib.IMAP4.error, OSError):
            self.session.shutdown()

    @staticmethod
    def _ok(response):
        code, data = response
        if code != "OK":
            raise RuntimeError("QQ 邮箱未完成请求")
        return data

    def _enter(self):
        self._ok(self.session.select("INBOX", readonly=True))
        _, data = self.session.response("UIDVALIDITY")
        validity = data[0] if len(data) == 1 else None
        if not isinstance(validity, bytes) or not validity.isdigit():
            raise RuntimeError("无法核对邮件标识")
        return validity.decode("ascii")

    def _fetch(self, uid, item):
        if not re.fullmatch(r"[1-9][0-9]*", uid):
            raise ValueError("无效邮件编号")
        data = self._ok(self.session.uid("FETCH", uid, item))
        raw = next((part[1] for part in data if isinstance(part, tuple) and isinstance(part[1], bytes)), None)
        if raw is None:
            raise LookupError("邮件不存在")
        return BytesParser(policy=policy.default).parsebytes(raw)

    def _fetch_headers_batch(self, uid_list):
        if not uid_list:
            return {}
        for uid in uid_list:
            if not re.fullmatch(r"[1-9][0-9]*", uid):
                raise ValueError("无效邮件编号")
        data = self._ok(self.session.uid("FETCH", ",".join(uid_list), "(UID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])"))
        parsed = {}
        for part in data:
            if not (isinstance(part, tuple) and isinstance(part[0], bytes) and isinstance(part[1], bytes)):
                continue
            match = re.search(rb"UID\s+([1-9][0-9]*)", part[0])
            if match:
                parsed[match.group(1).decode("ascii")] = BytesParser(policy=policy.default).parsebytes(part[1])
        return parsed

    def recent(self, query="", limit=30):
        if not isinstance(limit, int) or not 1 <= limit <= MAX_RECENT:
            raise ValueError("近期邮件范围无效")
        validity = self._enter()
        data = self._ok(self.session.uid("SEARCH", None, "ALL"))
        uids = (data[0] or b"").split() if data else []
        selected = [value.decode("ascii") for value in reversed(uids[-limit:])]
        headers = self._fetch_headers_batch(selected)
        results = []
        query = query.strip().casefold()
        for uid in selected:
            msg = headers.get(uid) or self._fetch(uid, "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
            row = {"account_id": self.account.id, "folder": "INBOX", "uidvalidity": validity, "uid": uid,
                   "from": str(msg.get("From", "")), "subject": str(msg.get("Subject", "")),
                   "date": str(msg.get("Date", ""))}
            if query in (row["from"] + " " + row["subject"]).casefold():
                results.append(row)
        return {"scope": f"收件箱最近 {limit} 封；仅检索发件人和主题", "items": results}

    def detail(self, ref):
        if ref.get("account_id") != self.account.id or ref.get("folder") != "INBOX":
            raise ValueError("邮件与账号不匹配")
        if ref.get("uidvalidity") != self._enter():
            raise LookupError("邮件编号已过期，请重新查询")
        # shortcut: capped text preview; load specific attachments only after the user asks.
        msg = self._fetch(ref["uid"], "(BODY.PEEK[]<0.65536>)")
        body = msg.get_body(preferencelist=("plain",))
        return {"account_id": self.account.id, "preview": body.get_content() if body else None,
                "scope": "从邮件前 64 KiB 提取纯文本，不渲染 HTML 或附件"}

def draft(account, to, subject, body, reply_account_id=None):
    if reply_account_id is not None and reply_account_id != account.id:
        raise ValueError("回复必须使用原收件账号")
    msg = EmailMessage(policy=policy.SMTP)
    msg["From"], msg["To"], msg["Subject"] = account.address, to, subject
    if len(msg["From"].addresses) != 1 or not msg["To"].addresses or msg["To"].defects:
        raise ValueError("发件人或收件人无效")
    msg.set_content(body)
    return {"state": "draft", "account_id": account.id, "from": str(msg["From"]),
            "to": [address.addr_spec for address in msg["To"].addresses], "subject": subject, "text": body}

def capabilities():
    return {"read": "requires_qq_account_authorization", "search": "recent_inbox_subject_sender",
            "draft": "local_only", "move": "not_enabled", "send": "not_enabled"}


class MailService:
    def __init__(self, providers=None):
        self.providers = providers if providers is not None else {}

    def call(self, request):
        operation = request["operation"]
        if operation == "capabilities":
            return capabilities()
        if operation == "setup_fields":
            return setup_fields()
        if operation not in {"recent", "detail", "draft"}:
            raise ValueError("该操作未启用")
        provider = self.providers.get(request["account_id"])
        if provider is None:
            raise ValueError("该账号尚未授权")
        if operation == "recent":
            return provider.recent(request.get("query", ""), request.get("limit", 30))
        if operation == "detail":
            return provider.detail(request["ref"])
        return draft(provider.account, request["to"], request["subject"], request["body"],
                     request.get("reply_account_id"))

if __name__ == "__main__":
    service = MailService()
    for line in sys.stdin:
        try:
            result = {"ok": True, "result": service.call(json.loads(line))}
        except (KeyError, TypeError, ValueError, RuntimeError, LookupError):
            # Never relay provider diagnostics, addresses, or credentials as error strings.
            result = {"ok": False, "error": "操作不受支持、参数无效或账号未授权"}
        print(json.dumps(result, ensure_ascii=False), flush=True)
