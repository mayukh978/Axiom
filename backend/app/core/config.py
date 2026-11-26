"""Central configuration, loaded from environment variables / .env."""
from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: str = "development"
    database_url: str = "sqlite:///./app.db"
    jwt_secret: str = "dev-only-insecure-secret"
    access_token_minutes: int = 60
    cookie_secure: bool = False
    cors_origins: str = "http://localhost:8000"
    admin_email: str = ""
    admin_password: str = ""
    max_failed_logins: int = 5
    lockout_minutes: int = 15
    contact_email: str = ""
    frontend_dir: str = ""
    payment_provider: str = "none"
    llm_provider: str = "none"
    llm_api_key: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
