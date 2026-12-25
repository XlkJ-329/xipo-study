"""Envelope for personal provider credentials. Legacy plaintext is read only."""

from base64 import urlsafe_b64encode
from hashlib import sha256

from cryptography.fernet import Fernet, InvalidToken

from .config import persistent_secret, settings

PREFIX = "enc:v1:"
_material = settings.data_encryption_key.strip() or persistent_secret(".enc_key")
_box = Fernet(urlsafe_b64encode(sha256(_material.encode()).digest()))


def encrypt(value: str) -> str:
    return PREFIX + _box.encrypt(value.encode()).decode() if value else ""


def decrypt(value: str) -> str:
    if not value.startswith(PREFIX):
        return value
    try:
        return _box.decrypt(value[len(PREFIX) :].encode()).decode()
    except InvalidToken:
        raise RuntimeError("个人通道密钥不可用，请检查数据加密配置") from None
