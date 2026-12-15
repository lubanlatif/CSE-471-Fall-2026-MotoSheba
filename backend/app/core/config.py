from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_ROOT_DIR = _BACKEND_DIR.parent


class Settings(BaseSettings):
    # --- Core Database & Auth ---
    MONGODB_URI: str = ""
    MONGODB_DB: str = "motosheba"
    JWT_SECRET: str = "motosheba_dev_jwt_secret_2026"
    APP_URL: str = "http://localhost:4321"
    ENVIRONMENT: str = "development"
    CORS_ORIGINS: str = "http://localhost:4321,http://127.0.0.1:4321"

    # --- Google Calendar API v3 (Feature 1) ---
    GOOGLE_CALENDAR_CLIENT_ID: str = ""
    GOOGLE_CALENDAR_CLIENT_SECRET: str = ""
    GOOGLE_CALENDAR_REFRESH_TOKEN: str = ""
    GOOGLE_CALENDAR_ID: str = "primary"

    # --- Google Maps Platform (Feature 3) ---
    GOOGLE_MAPS_API_KEY: str = ""

    # --- BulkBDSMS Gateway (Feature 6 - SMS) ---
    BULKBDSMS_API_KEY: str = ""
    BULKBDSMS_SENDER_ID: str = ""

    # --- Resend Email Delivery (Feature 6 - Email) ---
    RESEND_API_KEY: str = ""
    RESEND_FROM_EMAIL: str = "MotoSheba <no-reply@motosheba.com>"
    RESEND_WEBHOOK_SECRET: str = ""

    # --- PayStation Payment Gateway (Feature 7) ---
    PAYSTATION_ENV: str = "sandbox"
    PAYSTATION_BASE_URL: str = "https://sandbox.paystation.com.bd"
    PAYSTATION_MERCHANT_ID: str = ""
    PAYSTATION_PASSWORD: str = ""
    PAYSTATION_PAY_WITH_CHARGE: int = 0

    # --- Google Cloud Vision (Odometer OCR) ---
    GOOGLE_VISION_API_KEY: str = ""

    model_config = SettingsConfigDict(
        env_file=(str(_ROOT_DIR / ".env"), str(_BACKEND_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT.lower() in {"production", "prod"}

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]
        if self.APP_URL and self.APP_URL.rstrip("/") not in origins:
            origins.append(self.APP_URL.rstrip("/"))
        return origins


settings = Settings()
