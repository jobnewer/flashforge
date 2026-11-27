import logging
import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger(__name__)

# Load app/.env into os.environ before Settings is created.
# Dynamic attributes (jwt_secret_key, database_url, agent_core_url, ...) are read
# straight from os.environ by Settings.__getattr__, so .env must be materialized
# there no matter how the process was started: `python main.py`, `uvicorn main:app`,
# an IDE run configuration, or a startup script. Previously only the debugger path
# and start-atoms.ps1 loaded it, so a plain uvicorn start silently lost all config.
# override=False keeps real environment variables (systemd/Docker/CI) authoritative.
_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"
if _ENV_FILE.exists():
    load_dotenv(_ENV_FILE, override=False)


class Settings(BaseSettings):
    # Application
    app_name: str = "FastAPI Modular Template"
    debug: bool = False
    version: str = "1.0.0"

    # Server
    host: str = "0.0.0.0"
    port: int = 8000

    # AWS Lambda Configuration
    is_lambda: bool = False
    lambda_function_name: str = "fastapi-backend"
    aws_region: str = "us-east-1"

    @property
    def backend_url(self) -> str:
        """Generate backend URL from host and port."""
        if self.is_lambda:
            # In Lambda environment, return the API Gateway URL
            return os.environ.get(
                "PYTHON_BACKEND_URL", f"https://{self.lambda_function_name}.execute-api.{self.aws_region}.amazonaws.com"
            )
        else:
            # Use localhost for external callbacks instead of 0.0.0.0
            display_host = "127.0.0.1" if self.host == "0.0.0.0" else self.host
            return os.environ.get("PYTHON_BACKEND_URL", f"http://{display_host}:{self.port}")

    # MODULE_CONFIG_START
    # Publish（应用发布）
    publish_enabled: bool = True
    publish_public_enabled: bool = True
    # 公开站点对外 origin（如 https://pub.example.com）；为空时用当前请求的 origin
    public_site_origin: str = ""
    # 主站 origin（如 https://example.com），用于同源判定；为空时一律按同源处理（不下发 allow-same-origin）
    main_site_origin: str = ""
    # 独立子域部署时置 true；最终是否下发 allow-same-origin 还要按请求 Host 决策
    publish_sandbox_allow_same_origin: bool = False
    publish_max_files: int = 30
    publish_max_file_bytes: int = 1048576
    publish_max_total_bytes: int = 5242880
    publish_versions_keep: int = 10
    publish_max_sites_per_user: int = 20
    publish_rate_limit_per_minute: int = 10
    # Project Versions（草稿历史版本，§8.7：迭代比发布频繁，保留上限高于发布域）
    project_versions_keep: int = 20
    # MODULE_CONFIG_END

    model_config = SettingsConfigDict(case_sensitive=False, extra="ignore")

    def __getattr__(self, name: str) -> Any:
        """
        Dynamically read attributes from environment variables.
        For example: settings.opapi_key reads from OPAPI_KEY environment variable.

        Args:
            name: Attribute name (e.g., 'opapi_key')

        Returns:
            Value from environment variable

        Raises:
            AttributeError: If attribute doesn't exist and not found in environment variables
        """
        # Convert attribute name to environment variable name (snake_case -> UPPER_CASE)
        env_var_name = name.upper()

        # Check if environment variable exists
        if env_var_name in os.environ:
            value = os.environ[env_var_name]
            # Cache the value in instance dict to avoid repeated lookups
            self.__dict__[name] = value
            logger.debug(f"Read dynamic attribute {name} from environment variable {env_var_name}")
            return value

        # If not found, raise AttributeError to maintain normal Python behavior
        raise AttributeError(f"'{self.__class__.__name__}' object has no attribute '{name}'")


# Global settings instance
settings = Settings()
