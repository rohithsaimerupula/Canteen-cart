"""FastAPI application for Smart Canteen Hub (AGENTIX 2K26 — Problem Statement 01)."""

from collections import defaultdict
from contextlib import asynccontextmanager
import csv
from datetime import timedelta
import io
import json
import os
from pathlib import Path
import random
import secrets
import time
from typing import List, Optional
import urllib.error
import urllib.request

from fastapi import Depends, FastAPI, HTTPException, Query, Response, status
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
import qrcode
from sqlalchemy import func, text
from sqlalchemy.orm import Session, joinedload

from .auth import (
    create_access_token,
    get_current_user,
    hash_password,
    require_canteen_admin,
    require_student,
    verify_password,
)
from .database import Base, DB_FALLBACK_REASON, IS_SQLITE, SessionLocal, engine, get_db
from .models import Canteen, GroupCart, GroupCartItem, MenuItem, Order, OrderItem, User, VALID_CATEGORIES, utc_now
from .schemas import (
    AdminAnalyticsOut,
    AuthResponse,
    CanteenOut,
    DailyTrendPoint,
    DemandAdvisorItem,
    GoogleAuthRequest,
    GroupAddItemRequest,
    GroupCartOut,
    GroupCheckoutRequest,
    GroupCreateRequest,
    GroupItemOut,
    LoginRequest,
    MenuItemCreate,
    MenuItemOut,
    MenuItemUpdate,
    OrderCreateRequest,
    OrderItemOut,
    OrderOut,
    OrderStatusUpdateRequest,
    QrVerifyRequest,
    RegisterRequest,
    UserOut,
)
from .seed import seed_database

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
FRONTEND_DIR = ROOT_DIR / "frontend"
if not FRONTEND_DIR.exists() and (Path.cwd() / "frontend").exists():
    FRONTEND_DIR = Path.cwd() / "frontend"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Ensure tables exist and auto-seed only if empty."""
    db = SessionLocal()
    try:
        try:
            has_canteens = db.query(Canteen.id).first() is not None
        except Exception:
            db.rollback()
            Base.metadata.create_all(bind=engine)
            has_canteens = False
        if not has_canteens:
            Base.metadata.create_all(bind=engine)
            seed_database(db)
        try:
            if IS_SQLITE:
                cols = [r[1] for r in db.execute(text("PRAGMA table_info(orders)")).fetchall()]
                if "pickup_otp" not in cols:
                    db.execute(text("ALTER TABLE orders ADD COLUMN pickup_otp VARCHAR(8)"))
                    db.commit()
            else:
                db.execute(text("ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_otp VARCHAR(8)"))
                db.commit()
        except Exception as mig_exc:
            db.rollback()
            print(f"[lifespan] Column migration note: {mig_exc}")
    except Exception as exc:
        print(f"[lifespan] DB init warning: {exc}")
    finally:
        db.close()
    yield


app = FastAPI(
    title="Smart Canteen Hub — AGENTIX 2K26",
    description="Multi-canteen campus food ordering, live queue tracking, and inventory analytics.",
    version="1.0.0",
    lifespan=lifespan,
)

if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

_CACHE_TTL = 15.0
_canteens_cache = {"ts": 0.0, "data": None}
_menu_cache = {"ts": 0.0, "data": None}


def _invalidate_caches() -> None:
    _canteens_cache["ts"] = 0.0
    _menu_cache["ts"] = 0.0


# ---------------------------------------------------------------------------
# Helpers & Serializers
# ---------------------------------------------------------------------------

def _user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        name=user.name,
        email=user.email,
        role=user.role,
        canteen_id=user.canteen_id,
        canteen_name=user.canteen.name if user.canteen else None,
    )


def _effective_price(item: MenuItem) -> float:
    if item.is_rescue and item.rescue_price is not None and item.rescue_price > 0:
        return round(item.rescue_price, 2)
    return round(item.price, 2)


def _menu_item_out(item: MenuItem) -> MenuItemOut:
    is_quick = (
        item.is_available
        and item.stock_qty >= 15
        and item.category in ("Snacks", "Juice", "Tiffins")
    )
    return MenuItemOut(
        id=item.id,
        canteen_id=item.canteen_id,
        canteen_name=item.canteen.name if item.canteen else "",
        name=item.name,
        category=item.category,
        price=round(item.price, 2),
        effective_price=_effective_price(item),
        stock_qty=item.stock_qty,
        is_available=item.is_available,
        is_veg=item.is_veg,
        allergens=item.allergens,
        is_rescue=item.is_rescue,
        rescue_price=round(item.rescue_price, 2) if item.rescue_price is not None else None,
        image_url=item.image_url,
        is_quick_grab=is_quick,
    )


def _order_out(order: Order, orders_ahead: int = 0, include_otp: bool = False) -> OrderOut:
    return OrderOut(
        id=order.id,
        token_code=order.token_code,
        student_id=order.student_id,
        student_name=order.student.name if order.student else "Student",
        canteen_id=order.canteen_id,
        canteen_name=order.canteen.name if order.canteen else "",
        status=order.status,
        payment_mode=order.payment_mode,
        pickup_slot=order.pickup_slot or "ASAP (Immediate)",
        pickup_otp=order.pickup_otp if include_otp else None,
        total_amount=round(order.total_amount, 2),
        orders_ahead=orders_ahead,
        created_at=order.created_at,
        preparing_at=order.preparing_at,
        ready_at=order.ready_at,
        completed_at=order.completed_at,
        items=[
            OrderItemOut(
                id=oi.id,
                menu_item_id=oi.menu_item_id,
                item_name=oi.menu_item.name if oi.menu_item else "Item",
                category=oi.menu_item.category if oi.menu_item else "",
                quantity=oi.quantity,
                unit_price=round(oi.unit_price, 2),
                line_total=round(oi.unit_price * oi.quantity, 2),
            )
            for oi in order.items
        ],
    )


def _generate_token_code(db: Session, canteen: Canteen) -> str:
    words = [w for w in canteen.name.split() if w[0].isalnum()]
    prefix = "".join(w[0].upper() for w in words[:2]) or "SC"
    for _ in range(10):
        num = secrets.randbelow(900) + 100
        suffix = secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ")
        code = f"{prefix}-{num}{suffix}"
        if not db.query(Order.id).filter(Order.token_code == code).first():
            return code
    return f"{prefix}-{secrets.token_hex(3).upper()}"


def _assert_order_access(order: Optional[Order], user: User) -> Order:
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if user.role == "student" and order.student_id != user.id:
        raise HTTPException(status_code=403, detail="You can only access your own orders")
    if user.role == "canteen_admin" and order.canteen_id != user.canteen_id:
        raise HTTPException(status_code=403, detail="Order belongs to a different canteen")
    return order


# ---------------------------------------------------------------------------
# Frontend Pages
# ---------------------------------------------------------------------------

@app.get("/api/health", include_in_schema=False)
def health_check(db: Session = Depends(get_db)):
    db_status = "ok"
    try:
        db.execute(text("SELECT 1"))
    except Exception as exc:
        msg = str(exc).splitlines()[0][:180]
        db_status = f"error: {type(exc).__name__}: {msg}"
    return {
        "status": "ok",
        "frontend_exists": FRONTEND_DIR.exists(),
        "db": db_status,
        "db_backend": "sqlite" if IS_SQLITE else "postgres",
        "db_fallback": DB_FALLBACK_REASON or None,
    }


@app.get("/", include_in_schema=False)
def serve_student_app():
    if os.environ.get("APP_MODE", "").strip().lower() == "admin":
        return FileResponse(str(FRONTEND_DIR / "admin.html"))
    return FileResponse(str(FRONTEND_DIR / "index.html"))


@app.get("/admin", include_in_schema=False)
def serve_admin_app():
    return FileResponse(str(FRONTEND_DIR / "admin.html"))


@app.get("/display", include_in_schema=False)
def serve_display_kiosk():
    return FileResponse(str(FRONTEND_DIR / "display.html"))


@app.get("/api/display")
def public_display_board(
    canteen_id: Optional[int] = Query(default=None, gt=0),
    db: Session = Depends(get_db),
):
    """Public TV/Kiosk endpoint returning only non-sensitive token status for pickup screens."""
    query = (
        db.query(Order)
        .options(joinedload(Order.canteen))
        .filter(Order.status.in_(("Placed", "Preparing", "Ready")))
    )
    if canteen_id is not None:
        query = query.filter(Order.canteen_id == canteen_id)
    rows = query.order_by(Order.created_at.asc()).limit(40).all()

    preparing = []
    ready = []
    for o in rows:
        entry = {
            "token_code": o.token_code,
            "canteen_name": o.canteen.name if o.canteen else "",
            "status": o.status,
            "pickup_slot": o.pickup_slot or "ASAP",
        }
        if o.status == "Ready":
            ready.append(entry)
        else:
            preparing.append(entry)
    return {"preparing": preparing, "ready": ready}


# ---------------------------------------------------------------------------
# Auth Endpoints
# ---------------------------------------------------------------------------

@app.post("/api/auth/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register_student(payload: RegisterRequest, db: Session = Depends(get_db)):
    existing = db.query(User).filter(User.email == payload.email).first()
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user = User(
        name=payload.name.strip(),
        email=payload.email,
        role="student",
        canteen_id=None,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return AuthResponse(access_token=create_access_token(user), user=_user_out(user))


@app.post("/api/auth/login", response_model=AuthResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = (
        db.query(User)
        .options(joinedload(User.canteen))
        .filter(User.email == payload.email)
        .first()
    )
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    return AuthResponse(access_token=create_access_token(user), user=_user_out(user))


@app.get("/api/auth/me", response_model=UserOut)
def get_me(user: User = Depends(get_current_user)):
    return _user_out(user)


SUPABASE_URL_PUBLIC = os.environ.get("SUPABASE_URL", "https://qevmfofhscayauararaz.supabase.co").rstrip("/")
SUPABASE_PUB_KEY = os.environ.get(
    "SUPABASE_PUBLISHABLE_KEY",
    "sb_publishable_aQGJeyArwuGtZ-VXadk9PQ_XMpX5hGL",
)


@app.get("/api/config/supabase", include_in_schema=False)
def get_supabase_public_config():
    return {"supabase_url": SUPABASE_URL_PUBLIC, "publishable_key": SUPABASE_PUB_KEY}


@app.post("/api/auth/google", response_model=AuthResponse)
def google_oauth_exchange(payload: GoogleAuthRequest, db: Session = Depends(get_db)):
    """Verify a Supabase Google OAuth access_token and sign in or create a student account."""
    req = urllib.request.Request(
        f"{SUPABASE_URL_PUBLIC}/auth/v1/user",
        headers={
            "Authorization": f"Bearer {payload.access_token}",
            "apikey": SUPABASE_PUB_KEY,
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            supa_user = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise HTTPException(status_code=401, detail="Google authentication token could not be verified") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not reach Supabase Auth") from exc

    email = (supa_user.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="Google account did not return an email address")

    meta = supa_user.get("user_metadata") or {}
    full_name = (meta.get("full_name") or meta.get("name") or email.split("@")[0]).strip()[:100]

    user = db.query(User).options(joinedload(User.canteen)).filter(User.email == email).first()
    if user and user.role != "student":
        raise HTTPException(status_code=403, detail="Admin accounts must sign in via the Admin Portal")
    if not user:
        user = User(
            name=full_name,
            email=email,
            role="student",
            canteen_id=None,
            password_hash=hash_password(secrets.token_urlsafe(24)),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    elif full_name and user.name != full_name:
        user.name = full_name
        db.commit()
        db.refresh(user)

    return AuthResponse(access_token=create_access_token(user), user=_user_out(user))


# ---------------------------------------------------------------------------
# Canteen & Menu Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/canteens", response_model=List[CanteenOut])
def list_canteens(db: Session = Depends(get_db)):
    now_ts = time.monotonic()
    if _canteens_cache["data"] is not None and (now_ts - _canteens_cache["ts"]) < _CACHE_TTL:
        return _canteens_cache["data"]

    canteens = db.query(Canteen).order_by(Canteen.id.asc()).all()
    active_rows = (
        db.query(Order.canteen_id, func.count(Order.id))
        .filter(Order.status.in_(("Placed", "Preparing")))
        .group_by(Order.canteen_id)
        .all()
    )
    avail_rows = (
        db.query(MenuItem.canteen_id, func.count(MenuItem.id))
        .filter(MenuItem.is_available.is_(True), MenuItem.stock_qty > 0)
        .group_by(MenuItem.canteen_id)
        .all()
    )
    active_map = dict(active_rows)
    avail_map = dict(avail_rows)

    results: List[CanteenOut] = []
    for c in canteens:
        active_orders = active_map.get(c.id, 0)
        available_items = avail_map.get(c.id, 0)
        est_wait = max(2, active_orders * 2 + 2)
        results.append(
            CanteenOut(
                id=c.id,
                name=c.name,
                location=c.location,
                is_open=c.is_open,
                active_orders=active_orders,
                estimated_wait_mins=est_wait,
                available_items=available_items,
            )
        )
    _canteens_cache["data"] = results
    _canteens_cache["ts"] = now_ts
    return results


@app.get("/api/menu", response_model=List[MenuItemOut])
def list_menu(
    canteen_id: Optional[int] = Query(default=None, gt=0),
    category: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    veg_only: bool = Query(default=False),
    rescue_only: bool = Query(default=False),
    include_unavailable: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    query = db.query(MenuItem).options(joinedload(MenuItem.canteen))
    if canteen_id is not None:
        query = query.filter(MenuItem.canteen_id == canteen_id)
    if category and category != "All":
        if category not in VALID_CATEGORIES:
            raise HTTPException(status_code=400, detail=f"Invalid category. Allowed: {VALID_CATEGORIES}")
        query = query.filter(MenuItem.category == category)
    if veg_only:
        query = query.filter(MenuItem.is_veg.is_(True))
    if rescue_only:
        query = query.filter(MenuItem.is_rescue.is_(True))
    if not include_unavailable:
        query = query.filter(MenuItem.is_available.is_(True))
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(MenuItem.name.ilike(term))
    items = query.order_by(MenuItem.category.asc(), MenuItem.name.asc()).all()
    return [_menu_item_out(i) for i in items]


@app.post("/api/admin/menu", response_model=MenuItemOut, status_code=status.HTTP_201_CREATED)
def create_menu_item(
    payload: MenuItemCreate,
    admin: User = Depends(require_canteen_admin),
    db: Session = Depends(get_db),
):
    # Strictly locked to admin's assigned canteen_id
    item = MenuItem(
        canteen_id=admin.canteen_id,
        name=payload.name.strip(),
        category=payload.category,
        price=round(payload.price, 2),
        stock_qty=payload.stock_qty,
        is_available=payload.is_available,
        is_veg=payload.is_veg,
        allergens=payload.allergens.strip() if payload.allergens else None,
        is_rescue=payload.is_rescue,
        rescue_price=round(payload.rescue_price, 2) if payload.rescue_price is not None else None,
        image_url=payload.image_url.strip() if payload.image_url else None,
    )
    db.add(item)
    db.commit()
    _invalidate_caches()
    db.refresh(item)
    item = db.query(MenuItem).options(joinedload(MenuItem.canteen)).filter(MenuItem.id == item.id).first()
    return _menu_item_out(item)


@app.put("/api/admin/menu/{item_id}", response_model=MenuItemOut)
def update_menu_item(
    item_id: int,
    payload: MenuItemUpdate,
    admin: User = Depends(require_canteen_admin),
    db: Session = Depends(get_db),
):
    item = db.query(MenuItem).options(joinedload(MenuItem.canteen)).filter(MenuItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Menu item not found")
    if item.canteen_id != admin.canteen_id:
        raise HTTPException(status_code=403, detail="Cannot edit items from another canteen")

    if payload.name is not None:
        item.name = payload.name.strip()
    if payload.category is not None:
        item.category = payload.category
    if payload.price is not None:
        item.price = round(payload.price, 2)
    if payload.stock_qty is not None:
        item.stock_qty = payload.stock_qty
    if payload.is_available is not None:
        item.is_available = payload.is_available
    if payload.is_veg is not None:
        item.is_veg = payload.is_veg
    if payload.allergens is not None:
        item.allergens = payload.allergens.strip() or None
    if payload.is_rescue is not None:
        item.is_rescue = payload.is_rescue
    if payload.rescue_price is not None:
        item.rescue_price = round(payload.rescue_price, 2)
    if payload.image_url is not None:
        item.image_url = payload.image_url.strip() or None

    db.commit()
    _invalidate_caches()
    db.refresh(item)
    return _menu_item_out(item)


# ---------------------------------------------------------------------------
# Student Order & QR Endpoints
# ---------------------------------------------------------------------------

@app.post("/api/orders", response_model=OrderOut, status_code=status.HTTP_201_CREATED)
def place_order(
    payload: OrderCreateRequest,
    student: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    # 1. Idempotency check by request_id
    if payload.request_id:
        existing_req = (
            db.query(Order)
            .options(joinedload(Order.items).joinedload(OrderItem.menu_item), joinedload(Order.canteen), joinedload(Order.student))
            .filter(Order.student_id == student.id, Order.request_id == payload.request_id)
            .first()
        )
        if existing_req:
            return _order_out(existing_req)

    # Merge duplicate menu_item_id lines cleanly
    qty_by_item = defaultdict(int)
    for line in payload.items:
        qty_by_item[line.menu_item_id] += line.quantity

    # 2. Rapid duplicate-order guard (identical cart within 10 seconds)
    cutoff = utc_now() - timedelta(seconds=10)
    recent_orders = (
        db.query(Order)
        .options(joinedload(Order.items))
        .filter(
            Order.student_id == student.id,
            Order.canteen_id == payload.canteen_id,
            Order.created_at >= cutoff,
        )
        .all()
    )
    incoming_sig = sorted((mid, q) for mid, q in qty_by_item.items())
    for ro in recent_orders:
        ro_sig = sorted((oi.menu_item_id, oi.quantity) for oi in ro.items)
        if ro_sig == incoming_sig:
            raise HTTPException(
                status_code=409,
                detail="Duplicate order detected within 10 seconds. Check your Order Tracker.",
            )

    canteen = db.query(Canteen).filter(Canteen.id == payload.canteen_id).first()
    if not canteen:
        raise HTTPException(status_code=404, detail="Selected canteen not found")
    if not canteen.is_open:
        raise HTTPException(status_code=400, detail="This canteen is currently closed")

    # 3. Atomic stock check & decrement inside DB transaction
    try:
        menu_items = (
            db.query(MenuItem)
            .filter(MenuItem.id.in_(list(qty_by_item.keys())))
            .with_for_update()
            .all()
        )
        menu_map = {m.id: m for m in menu_items}

        total_amount = 0.0
        order_lines: List[OrderItem] = []

        for mid, req_qty in qty_by_item.items():
            m = menu_map.get(mid)
            if not m:
                raise HTTPException(status_code=404, detail=f"Menu item #{mid} not found")
            if m.canteen_id != payload.canteen_id:
                raise HTTPException(
                    status_code=400,
                    detail=f"'{m.name}' belongs to a different canteen. Keep 1 canteen per order.",
                )
            if not m.is_available:
                raise HTTPException(status_code=400, detail=f"'{m.name}' is currently marked Sold Out")
            if m.stock_qty < req_qty:
                raise HTTPException(
                    status_code=400,
                    detail=f"Insufficient stock for '{m.name}' (only {m.stock_qty} left)",
                )

            unit_p = _effective_price(m)
            m.stock_qty -= req_qty
            total_amount += unit_p * req_qty
            order_lines.append(
                OrderItem(menu_item_id=m.id, quantity=req_qty, unit_price=unit_p)
            )

        order = Order(
            token_code=_generate_token_code(db, canteen),
            student_id=student.id,
            canteen_id=canteen.id,
            status="Placed",
            payment_mode="SIMULATED_RECORDED",
            pickup_slot=(payload.pickup_slot or "ASAP (Immediate)").strip(),
            pickup_otp=f"{secrets.randbelow(9000) + 1000}",
            total_amount=round(total_amount, 2),
            request_id=payload.request_id,
            created_at=utc_now(),
            items=order_lines,
        )
        db.add(order)
        db.commit()
        _invalidate_caches()
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Could not place order: {exc}") from exc

    saved = (
        db.query(Order)
        .options(joinedload(Order.items).joinedload(OrderItem.menu_item), joinedload(Order.canteen), joinedload(Order.student))
        .filter(Order.id == order.id)
        .first()
    )
    ahead = (
        db.query(func.count(Order.id))
        .filter(
            Order.canteen_id == saved.canteen_id,
            Order.status.in_(["Placed", "Preparing"]),
            Order.id < saved.id,
        )
        .scalar()
        or 0
    )
    return _order_out(saved, orders_ahead=int(ahead), include_otp=True)


@app.get("/api/orders/my", response_model=List[OrderOut])
def my_orders(
    student: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    orders = (
        db.query(Order)
        .options(joinedload(Order.items).joinedload(OrderItem.menu_item), joinedload(Order.canteen), joinedload(Order.student))
        .filter(Order.student_id == student.id)
        .order_by(Order.created_at.desc())
        .limit(40)
        .all()
    )
    has_active = any(o.status in ("Placed", "Preparing") for o in orders)
    active_pairs = (
        db.query(Order.id, Order.canteen_id)
        .filter(Order.status.in_(["Placed", "Preparing"]))
        .all()
        if has_active
        else []
    )
    result = []
    for o in orders:
        ahead = (
            sum(1 for oid, cid in active_pairs if cid == o.canteen_id and oid < o.id)
            if o.status in ("Placed", "Preparing")
            else 0
        )
        result.append(_order_out(o, orders_ahead=ahead, include_otp=True))
    return result


@app.get("/api/orders/{order_id}", response_model=OrderOut)
def get_order_detail(
    order_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    order = (
        db.query(Order)
        .options(joinedload(Order.items).joinedload(OrderItem.menu_item), joinedload(Order.canteen), joinedload(Order.student))
        .filter(Order.id == order_id)
        .first()
    )
    order = _assert_order_access(order, user)
    return _order_out(order)


@app.get("/api/orders/{order_id}/qr")
def get_order_qr(
    order_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    order = db.query(Order).filter(Order.id == order_id).first()
    order = _assert_order_access(order, user)

    qr_payload = f"SMART_CANTEEN|TOKEN:{order.token_code}|CANTEEN:{order.canteen_id}|ORDER:{order.id}"
    qr = qrcode.QRCode(version=1, box_size=8, border=2)
    qr.add_data(qr_payload)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#111111", back_color="#FAF8F5")

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")


# ---------------------------------------------------------------------------
# Canteen Admin Queue, Status, Simulate Rush & Analytics
# ---------------------------------------------------------------------------

VALID_TRANSITIONS = {
    "Placed": ("Preparing", "Cancelled"),
    "Preparing": ("Ready", "Cancelled"),
    "Ready": ("Completed",),
    "Completed": (),
    "Cancelled": (),
}


@app.get("/api/admin/orders", response_model=List[OrderOut])
def admin_list_orders(
    status_filter: Optional[str] = Query(default=None),
    token_code: Optional[str] = Query(default=None),
    admin: User = Depends(require_canteen_admin),
    db: Session = Depends(get_db),
):
    query = (
        db.query(Order)
        .options(joinedload(Order.items).joinedload(OrderItem.menu_item), joinedload(Order.canteen), joinedload(Order.student))
        .filter(Order.canteen_id == admin.canteen_id)
    )
    if status_filter and status_filter != "All":
        query = query.filter(Order.status == status_filter)
    if token_code:
        query = query.filter(Order.token_code.ilike(f"%{token_code.strip()}%"))

    orders = query.order_by(Order.created_at.desc()).limit(60).all()
    return [_order_out(o) for o in orders]


@app.patch("/api/admin/orders/{order_id}/status", response_model=OrderOut)
def update_order_status(
    order_id: int,
    payload: OrderStatusUpdateRequest,
    admin: User = Depends(require_canteen_admin),
    db: Session = Depends(get_db),
):
    order = (
        db.query(Order)
        .options(joinedload(Order.items).joinedload(OrderItem.menu_item), joinedload(Order.canteen), joinedload(Order.student))
        .filter(Order.id == order_id)
        .first()
    )
    order = _assert_order_access(order, admin)

    allowed = VALID_TRANSITIONS.get(order.status, ())
    if payload.status not in allowed:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot transition order from '{order.status}' to '{payload.status}'",
        )

    now = utc_now()
    if payload.status == "Preparing":
        order.preparing_at = now
    elif payload.status == "Ready":
        if not order.preparing_at:
            order.preparing_at = now
        order.ready_at = now
    elif payload.status == "Completed":
        if order.pickup_otp and not payload.qr_verified:
            entered = (payload.otp or "").strip()
            if entered != order.pickup_otp:
                raise HTTPException(
                    status_code=400,
                    detail="Invalid Pickup OTP — ask student for their 4-digit OTP or scan their QR pass",
                )
        if not order.ready_at:
            order.ready_at = now
        order.completed_at = now
    elif payload.status == "Cancelled":
        # Restore stock automatically if cancelled via API
        for oi in order.items:
            if oi.menu_item:
                oi.menu_item.stock_qty += oi.quantity

    order.status = payload.status
    db.commit()
    _invalidate_caches()
    db.refresh(order)
    return _order_out(order)


@app.get("/api/admin/batch-prep")
def admin_batch_prep(
    admin: User = Depends(require_canteen_admin),
    db: Session = Depends(get_db),
):
    """Aggregate active pre-booked items by pickup_slot so kitchen staff can batch-cook before breaks."""
    active_orders = (
        db.query(Order)
        .options(joinedload(Order.items).joinedload(OrderItem.menu_item))
        .filter(
            Order.canteen_id == admin.canteen_id,
            Order.status.in_(("Placed", "Preparing")),
        )
        .all()
    )
    slots = defaultdict(lambda: defaultdict(int))
    order_counts = defaultdict(int)
    for o in active_orders:
        slot = o.pickup_slot or "ASAP (Immediate)"
        order_counts[slot] += 1
        for oi in o.items:
            name = oi.menu_item.name if oi.menu_item else f"Item #{oi.menu_item_id}"
            slots[slot][name] += oi.quantity

    return [
        {
            "pickup_slot": slot,
            "orders_count": order_counts[slot],
            "items": [{"name": k, "qty": v} for k, v in sorted(items_map.items(), key=lambda kv: -kv[1])],
        }
        for slot, items_map in slots.items()
    ]


@app.get("/api/admin/analytics", response_model=AdminAnalyticsOut)
def admin_analytics(
    admin: User = Depends(require_canteen_admin),
    db: Session = Depends(get_db),
):
    canteen = db.query(Canteen).filter(Canteen.id == admin.canteen_id).first()
    now = utc_now()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_start = today_start - timedelta(days=6)

    weekly_orders_q = (
        db.query(Order)
        .options(joinedload(Order.items).joinedload(OrderItem.menu_item))
        .filter(
            Order.canteen_id == admin.canteen_id,
            Order.status != "Cancelled",
            Order.created_at >= week_start,
        )
        .all()
    )

    today_orders_list = [o for o in weekly_orders_q if o.created_at >= today_start]
    today_revenue = round(sum(o.total_amount for o in today_orders_list), 2)
    weekly_revenue = round(sum(o.total_amount for o in weekly_orders_q), 2)

    # Top-selling category (today, fallback to weekly)
    cat_counts = defaultdict(int)
    sold_today_by_item = defaultdict(int)
    for o in today_orders_list:
        for oi in o.items:
            if oi.menu_item:
                cat_counts[oi.menu_item.category] += oi.quantity
                sold_today_by_item[oi.menu_item_id] += oi.quantity

    if not cat_counts:
        for o in weekly_orders_q:
            for oi in o.items:
                if oi.menu_item:
                    cat_counts[oi.menu_item.category] += oi.quantity

    top_category = max(cat_counts, key=cat_counts.get) if cat_counts else "—"

    # Avg prep time (Placed -> Ready) for today, fallback to 7-day
    prep_samples = [
        (o.ready_at - o.created_at).total_seconds() / 60.0
        for o in today_orders_list
        if o.ready_at is not None
    ]
    if not prep_samples:
        prep_samples = [
            (o.ready_at - o.created_at).total_seconds() / 60.0
            for o in weekly_orders_q
            if o.ready_at is not None
        ]
    avg_prep_mins = round(sum(prep_samples) / len(prep_samples), 1) if prep_samples else 0.0

    # 7-day trend
    day_buckets = {}
    for i in range(6, -1, -1):
        d = (today_start - timedelta(days=i)).date()
        day_buckets[d] = {"orders": 0, "revenue": 0.0}
    for o in weekly_orders_q:
        d = o.created_at.date()
        if d in day_buckets:
            day_buckets[d]["orders"] += 1
            day_buckets[d]["revenue"] += o.total_amount

    weekly_trend = [
        DailyTrendPoint(
            date_label=d.strftime("%d %b"),
            orders_count=vals["orders"],
            revenue=round(vals["revenue"], 2),
        )
        for d, vals in day_buckets.items()
    ]

    # Low stock & Demand/Wastage advisor
    canteen_items = (
        db.query(MenuItem)
        .options(joinedload(MenuItem.canteen))
        .filter(MenuItem.canteen_id == admin.canteen_id)
        .order_by(MenuItem.stock_qty.asc())
        .all()
    )
    low_stock_items = [_menu_item_out(i) for i in canteen_items if i.stock_qty <= 5]

    demand_advisor: List[DemandAdvisorItem] = []
    if len(today_orders_list) >= 3:
        for item in canteen_items:
            sold = sold_today_by_item.get(item.id, 0)
            if sold >= 5 and item.stock_qty <= 8:
                demand_advisor.append(
                    DemandAdvisorItem(
                        menu_item_id=item.id,
                        name=item.name,
                        category=item.category,
                        stock_qty=item.stock_qty,
                        sold_today=sold,
                        flag="High Demand",
                        advice=f"Restock soon — suggest prepping {sold + 10} units",
                    )
                )
            elif item.stock_qty >= 15 and sold <= 1:
                demand_advisor.append(
                    DemandAdvisorItem(
                        menu_item_id=item.id,
                        name=item.name,
                        category=item.category,
                        stock_qty=item.stock_qty,
                        sold_today=sold,
                        flag="Overstock Risk",
                        advice=f"Slow today — reduce tomorrow's prep to ~{max(5, item.stock_qty // 2)} units",
                    )
                )

    ready_tokens = [
        o.token_code
        for o in today_orders_list
        if o.status == "Ready"
    ]

    return AdminAnalyticsOut(
        canteen_id=admin.canteen_id,
        canteen_name=canteen.name if canteen else "",
        today_orders=len(today_orders_list),
        today_revenue=today_revenue,
        weekly_orders=len(weekly_orders_q),
        weekly_revenue=weekly_revenue,
        top_category=top_category,
        avg_prep_mins=avg_prep_mins,
        low_stock_items=low_stock_items,
        weekly_trend=weekly_trend,
        demand_advisor=demand_advisor[:8],
        ready_tokens=ready_tokens,
    )


@app.get("/api/admin/analytics/export")
def export_weekly_csv(
    admin: User = Depends(require_canteen_admin),
    db: Session = Depends(get_db),
):
    week_start = utc_now().replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=6)
    orders = (
        db.query(Order)
        .filter(Order.canteen_id == admin.canteen_id, Order.created_at >= week_start)
        .order_by(Order.created_at.desc())
        .all()
    )

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Order ID", "Token Code", "Status", "Payment Mode", "Total (INR)", "Created At"])
    for o in orders:
        writer.writerow([
            o.id,
            o.token_code,
            o.status,
            o.payment_mode,
            f"{o.total_amount:.2f}",
            o.created_at.strftime("%Y-%m-%d %H:%M:%S"),
        ])

    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=canteen_weekly_report.csv"},
    )


# ---------------------------------------------------------------------------
# Group Ordering Endpoints
# ---------------------------------------------------------------------------

def _group_cart_out(gc: GroupCart) -> GroupCartOut:
    items_out: List[GroupItemOut] = []
    total = 0.0
    for gi in gc.items:
        unit_p = _effective_price(gi.menu_item) if gi.menu_item else 0.0
        total += unit_p * gi.quantity
        items_out.append(
            GroupItemOut(
                id=gi.id,
                menu_item_id=gi.menu_item_id,
                item_name=gi.menu_item.name if gi.menu_item else "Item",
                unit_price=unit_p,
                quantity=gi.quantity,
                added_by_name=gi.added_by_name,
            )
        )
    return GroupCartOut(
        id=gc.id,
        join_code=gc.join_code,
        canteen_id=gc.canteen_id,
        canteen_name=gc.canteen.name if gc.canteen else "",
        creator_id=gc.creator_id,
        is_closed=gc.is_closed,
        total_amount=round(total, 2),
        items=items_out,
    )


@app.post("/api/groups", response_model=GroupCartOut, status_code=status.HTTP_201_CREATED)
def create_group_cart(
    payload: GroupCreateRequest,
    student: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    canteen = db.query(Canteen).filter(Canteen.id == payload.canteen_id).first()
    if not canteen:
        raise HTTPException(status_code=404, detail="Canteen not found")

    code = f"GRP-{secrets.randbelow(9000) + 1000}"
    while db.query(GroupCart.id).filter(GroupCart.join_code == code).first():
        code = f"GRP-{secrets.randbelow(9000) + 1000}"

    gc = GroupCart(join_code=code, canteen_id=canteen.id, creator_id=student.id)
    db.add(gc)
    db.commit()
    loaded = (
        db.query(GroupCart)
        .options(joinedload(GroupCart.canteen), joinedload(GroupCart.items).joinedload(GroupCartItem.menu_item))
        .filter(GroupCart.id == gc.id)
        .first()
    )
    return _group_cart_out(loaded)


@app.get("/api/groups/{join_code}", response_model=GroupCartOut)
def get_group_cart(
    join_code: str,
    _student: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    gc = (
        db.query(GroupCart)
        .options(joinedload(GroupCart.canteen), joinedload(GroupCart.items).joinedload(GroupCartItem.menu_item))
        .filter(GroupCart.join_code == join_code.strip().upper())
        .first()
    )
    if not gc:
        raise HTTPException(status_code=404, detail="Group order code not found")
    return _group_cart_out(gc)


@app.post("/api/groups/{join_code}/items", response_model=GroupCartOut)
def add_group_item(
    join_code: str,
    payload: GroupAddItemRequest,
    student: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    gc = db.query(GroupCart).filter(GroupCart.join_code == join_code.strip().upper()).first()
    if not gc:
        raise HTTPException(status_code=404, detail="Group order not found")
    if gc.is_closed:
        raise HTTPException(status_code=400, detail="This group order is already checked out")

    item = db.query(MenuItem).filter(MenuItem.id == payload.menu_item_id).first()
    if not item or item.canteen_id != gc.canteen_id:
        raise HTTPException(status_code=400, detail="Item must belong to the group's selected canteen")
    if not item.is_available or item.stock_qty < payload.quantity:
        raise HTTPException(status_code=400, detail=f"Insufficient stock for '{item.name}'")

    gi = GroupCartItem(
        group_cart_id=gc.id,
        menu_item_id=item.id,
        added_by_id=student.id,
        added_by_name=student.name,
        quantity=payload.quantity,
    )
    db.add(gi)
    db.commit()
    loaded = (
        db.query(GroupCart)
        .options(joinedload(GroupCart.canteen), joinedload(GroupCart.items).joinedload(GroupCartItem.menu_item))
        .filter(GroupCart.id == gc.id)
        .first()
    )
    return _group_cart_out(loaded)


@app.post("/api/groups/{join_code}/checkout", response_model=OrderOut, status_code=status.HTTP_201_CREATED)
def checkout_group_cart(
    join_code: str,
    payload: GroupCheckoutRequest,
    student: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    gc = (
        db.query(GroupCart)
        .options(joinedload(GroupCart.canteen), joinedload(GroupCart.items))
        .filter(GroupCart.join_code == join_code.strip().upper())
        .first()
    )
    if not gc:
        raise HTTPException(status_code=404, detail="Group order not found")
    if gc.is_closed:
        raise HTTPException(status_code=400, detail="Group order already placed")
    if not gc.items:
        raise HTTPException(status_code=400, detail="Group tray is empty")

    qty_by_item = defaultdict(int)
    for gi in gc.items:
        qty_by_item[gi.menu_item_id] += gi.quantity

    try:
        menu_items = (
            db.query(MenuItem)
            .filter(MenuItem.id.in_(list(qty_by_item.keys())))
            .with_for_update()
            .all()
        )
        menu_map = {m.id: m for m in menu_items}
        total_amount = 0.0
        order_lines: List[OrderItem] = []

        for mid, req_qty in qty_by_item.items():
            m = menu_map.get(mid)
            if not m or m.canteen_id != gc.canteen_id or not m.is_available or m.stock_qty < req_qty:
                name = m.name if m else f"#{mid}"
                raise HTTPException(status_code=400, detail=f"'{name}' is out of stock for group checkout")
            unit_p = _effective_price(m)
            m.stock_qty -= req_qty
            total_amount += unit_p * req_qty
            order_lines.append(OrderItem(menu_item_id=m.id, quantity=req_qty, unit_price=unit_p))

        order = Order(
            token_code=_generate_token_code(db, gc.canteen),
            student_id=student.id,
            canteen_id=gc.canteen_id,
            status="Placed",
            payment_mode="SIMULATED_RECORDED",
            pickup_slot=(payload.pickup_slot or "ASAP (Immediate)").strip(),
            pickup_otp=f"{secrets.randbelow(9000) + 1000}",
            total_amount=round(total_amount, 2),
            request_id=f"grp-{gc.join_code}",
            created_at=utc_now(),
            items=order_lines,
        )
        gc.is_closed = True
        db.add(order)
        db.commit()
        _invalidate_caches()
        _invalidate_caches()
    except HTTPException:
        db.rollback()
        raise

    saved = (
        db.query(Order)
        .options(joinedload(Order.items).joinedload(OrderItem.menu_item), joinedload(Order.canteen), joinedload(Order.student))
        .filter(Order.id == order.id)
        .first()
    )
    return _order_out(saved)


# ---------------------------------------------------------------------------
# Admin QR Scanner / Verifier
# ---------------------------------------------------------------------------

@app.post("/api/admin/verify-qr", response_model=OrderOut)
def verify_qr_payload(
    payload: QrVerifyRequest,
    admin: User = Depends(require_canteen_admin),
    db: Session = Depends(get_db),
):
    raw = payload.qr_payload.strip()
    token_code = raw
    if "TOKEN:" in raw:
        for part in raw.split("|"):
            if part.startswith("TOKEN:"):
                token_code = part.split(":", 1)[1].strip()
                break

    order = (
        db.query(Order)
        .options(joinedload(Order.items).joinedload(OrderItem.menu_item), joinedload(Order.canteen), joinedload(Order.student))
        .filter(Order.token_code == token_code.upper())
        .first()
    )
    order = _assert_order_access(order, admin)
    return _order_out(order)
