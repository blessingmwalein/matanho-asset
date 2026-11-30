from __future__ import annotations
import base64, hashlib, json
from cryptography.fernet import Fernet, InvalidToken
from ..config import settings

def _fernet() -> Fernet|None:
    if not settings.field_encryption_key: return None
    key=base64.urlsafe_b64encode(hashlib.sha256(settings.field_encryption_key.encode()).digest())
    return Fernet(key)

def encrypt_json(value: dict) -> str:
    raw=json.dumps(value,separators=(',',':')).encode(); f=_fernet()
    if not f: return 'plain:'+base64.urlsafe_b64encode(raw).decode()
    return 'fernet:'+f.encrypt(raw).decode()

def decrypt_json(value: str) -> dict:
    if not value: return {}
    try:
        if value.startswith('fernet:'):
            f=_fernet();
            if not f: return {}
            raw=f.decrypt(value[7:].encode())
        elif value.startswith('plain:'): raw=base64.urlsafe_b64decode(value[6:])
        else: return {}
        return json.loads(raw)
    except Exception: return {}
