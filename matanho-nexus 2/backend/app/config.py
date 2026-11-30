from __future__ import annotations
import os
from dataclasses import dataclass


def _bool(name: str, default: bool=False) -> bool:
    return os.getenv(name, str(default)).lower() in {"1","true","yes","on"}

@dataclass(frozen=True)
class Settings:
    app_name: str = os.getenv("APP_NAME", "Matanho Nexus")
    env: str = os.getenv("APP_ENV", "development")
    database_url: str = os.getenv("DATABASE_URL", "sqlite:///./matanho.db")
    jwt_secret: str = os.getenv("JWT_SECRET", "dev-only-change-me-please-32-characters")
    jwt_issuer: str = os.getenv("JWT_ISSUER", "matanho-nexus")
    jwt_audience: str = os.getenv("JWT_AUDIENCE", "matanho-nexus-ui")
    access_minutes: int = int(os.getenv("ACCESS_TOKEN_MINUTES", "30"))
    session_hours: int = int(os.getenv("SESSION_HOURS", "10"))
    secure_cookies: bool = _bool("SECURE_COOKIES", False)
    bootstrap_seed: bool = _bool("BOOTSTRAP_SEED", True)
    document_root: str = os.getenv("DOCUMENT_ROOT", "./storage")
    max_upload_mb: int = int(os.getenv("MAX_UPLOAD_MB", "20"))
    research_timeout: float = float(os.getenv("RESEARCH_TIMEOUT", "10"))
    research_user_agent: str = os.getenv("RESEARCH_USER_AGENT", "MatanhoNexusResearch/2.0 (+compliance-reviewed)")
    require_mfa_privileged: bool = _bool("REQUIRE_MFA_PRIVILEGED", False)
    field_encryption_key: str = os.getenv("FIELD_ENCRYPTION_KEY", "")
    cors_origins: tuple[str, ...] = tuple(x.strip() for x in os.getenv("CORS_ORIGINS", "").split(",") if x.strip())

    @property
    def production(self) -> bool:
        return self.env.lower() == "production"

settings = Settings()

def validate_production() -> None:
    if not settings.production:
        return
    problems=[]
    if settings.bootstrap_seed:
        problems.append("BOOTSTRAP_SEED must be false in production")
    if len(settings.jwt_secret) < 48 or "change-me" in settings.jwt_secret:
        problems.append("JWT_SECRET must be a unique production secret of at least 48 characters")
    if settings.database_url.startswith("sqlite"):
        problems.append("Production must use PostgreSQL, not SQLite")
    if not settings.secure_cookies:
        problems.append("SECURE_COOKIES must be true in production")
    if not settings.require_mfa_privileged:
        problems.append("REQUIRE_MFA_PRIVILEGED must be true in production")
    if len(settings.field_encryption_key) < 24:
        problems.append("FIELD_ENCRYPTION_KEY must be a unique production secret of at least 24 characters")
    if '*' in settings.cors_origins:
        problems.append("Wildcard CORS origins are not permitted in production")
    if problems:
        raise RuntimeError("Production configuration rejected: " + "; ".join(problems))
