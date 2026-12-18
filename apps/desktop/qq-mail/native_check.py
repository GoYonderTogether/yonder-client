"""Private check launched by the signed local app, not an Agent or MCP command."""
import contextlib
import json
import imaplib
import sys
from mail_service import Account, QQInbox

def check(request, connect=QQInbox.connect):
    provider = None
    try:
        provider = connect(Account("qq-native-check", request["address"]), request["code"])
        recent = provider.recent(limit=10)
        query = request.get("query", "").strip().casefold()
        matches = sum(query in (item["from"] + " " + item["subject"]).casefold()
                      for item in recent["items"]) if query else None
        return {"status": "verified", "recent": len(recent["items"]), "matches": matches}
    except imaplib.IMAP4.abort:
        return {"status": "unreachable"}
    except imaplib.IMAP4.error:
        return {"status": "rejected"}
    except (OSError, TimeoutError):
        return {"status": "unreachable"}
    except Exception:
        return {"status": "not_verified"}
    finally:
        if provider is not None:
            with contextlib.suppress(OSError, imaplib.IMAP4.error):
                provider.close()

if __name__ == "__main__":
    try:
        line = sys.stdin.buffer.readline(8192)
        result = check(json.loads(line))
    except Exception:
        result = {"status": "not_verified"}
    print(json.dumps(result), flush=True)
