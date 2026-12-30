"""Database configuration and session management (Supabase PostgreSQL + SQLite fallback)."""

import os
from pathlib import Path
import ssl
from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker
from sqlalchemy.pool import NullPool

BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent
DB_PATH = Path("/tmp/canteen.db") if os.environ.get("VERCEL") else (BASE_DIR / "canteen.db")


def _load_dotenv() -> None:
    """Load key=value pairs from project .env if present (stdlib only)."""
    env_file = ROOT_DIR / ".env"
    if not env_file.exists():
        return
    for raw_line in env_file.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


_load_dotenv()

_raw_url = os.environ.get("DATABASE_URL", "").strip().strip('"').strip("'")
if _raw_url.startswith("DATABASE_URL="):
    _raw_url = _raw_url.split("=", 1)[1].strip().strip('"').strip("'")
if "pooler.supabase.com:5432/" in _raw_url:
    _raw_url = _raw_url.replace("pooler.supabase.com:5432/", "pooler.supabase.com:6543/", 1)
if _raw_url.startswith("postgres://"):
    _raw_url = _raw_url.replace("postgres://", "postgresql+pg8000://", 1)
elif _raw_url.startswith("postgresql://"):
    _raw_url = _raw_url.replace("postgresql://", "postgresql+pg8000://", 1)
elif _raw_url.startswith("postgresql+psycopg2://"):
    _raw_url = _raw_url.replace("postgresql+psycopg2://", "postgresql+pg8000://", 1)

if _raw_url and "?" in _raw_url:
    _raw_url = _raw_url.split("?", 1)[0]

SQLALCHEMY_DATABASE_URL = _raw_url or f"sqlite:///{DB_PATH.as_posix()}"
IS_SQLITE = SQLALCHEMY_DATABASE_URL.startswith("sqlite")
DB_FALLBACK_REASON = "" if _raw_url else "DATABASE_URL env var is empty/missing"

if IS_SQLITE:
    engine = create_engine(
        SQLALCHEMY_DATABASE_URL,
        connect_args={"check_same_thread": False, "timeout": 15},
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        """Enable foreign keys and WAL mode for SQLite."""
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()
else:
    # Supabase PostgreSQL connection via pure-Python pg8000
    _ssl_ctx = ssl.create_default_context()
    _ssl_ctx.check_hostname = False
    _ssl_ctx.verify_mode = ssl.CERT_NONE
    _pg_args = {"ssl_context": _ssl_ctx, "timeout": 8}

    try:
        if os.environ.get("VERCEL"):
            engine = create_engine(
                SQLALCHEMY_DATABASE_URL,
                poolclass=NullPool,
                connect_args=_pg_args,
            )
        else:
            engine = create_engine(
                SQLALCHEMY_DATABASE_URL,
                pool_pre_ping=True,
                pool_size=5,
                max_overflow=10,
                connect_args=_pg_args,
            )
    except Exception as exc:
        DB_FALLBACK_REASON = f"{type(exc).__name__}: {exc}"
        print(f"[database] Falling back to SQLite because DATABASE_URL failed: {exc}")
        SQLALCHEMY_DATABASE_URL = f"sqlite:///{DB_PATH.as_posix()}"
        IS_SQLITE = True
        engine = create_engine(
            SQLALCHEMY_DATABASE_URL,
            connect_args={"check_same_thread": False, "timeout": 15},
        )

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    """Yield a database session and ensure it closes after the request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
