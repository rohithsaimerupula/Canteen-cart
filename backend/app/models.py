"""SQLAlchemy ORM models for Smart Canteen Hub."""

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from .database import Base

VALID_CATEGORIES = (
    "Snacks",
    "Tiffins",
    "Juice",
    "Meals",
    "Fast Foods",
    "Biryani",
)

VALID_ROLES = ("student", "canteen_admin")
VALID_ORDER_STATUSES = ("Placed", "Preparing", "Ready", "Completed", "Cancelled")


def utc_now() -> datetime:
    """Return timezone-naive UTC datetime for consistent SQLite storage."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Canteen(Base):
    __tablename__ = "canteens"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), unique=True, nullable=False)
    location = Column(String(160), nullable=False)
    is_open = Column(Boolean, default=True, nullable=False)

    menu_items = relationship("MenuItem", back_populates="canteen", cascade="all, delete-orphan")
    orders = relationship("Order", back_populates="canteen")


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    email = Column(String(150), unique=True, index=True, nullable=False)
    role = Column(String(30), nullable=False, default="student")
    canteen_id = Column(Integer, ForeignKey("canteens.id"), nullable=True)
    password_hash = Column(String(256), nullable=False)

    canteen = relationship("Canteen")
    orders = relationship("Order", back_populates="student")


class MenuItem(Base):
    __tablename__ = "menu_items"

    id = Column(Integer, primary_key=True, index=True)
    canteen_id = Column(Integer, ForeignKey("canteens.id"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    category = Column(String(40), nullable=False, index=True)
    price = Column(Float, nullable=False)
    stock_qty = Column(Integer, nullable=False, default=0)
    is_available = Column(Boolean, nullable=False, default=True)
    is_veg = Column(Boolean, nullable=False, default=True)
    allergens = Column(String(200), nullable=True)
    is_rescue = Column(Boolean, nullable=False, default=False)
    rescue_price = Column(Float, nullable=True)
    image_url = Column(String(500), nullable=True)

    canteen = relationship("Canteen", back_populates="menu_items")


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint("student_id", "request_id", name="uq_student_request_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    token_code = Column(String(24), unique=True, index=True, nullable=False)
    student_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    canteen_id = Column(Integer, ForeignKey("canteens.id"), nullable=False, index=True)
    status = Column(String(20), nullable=False, default="Placed", index=True)
    payment_mode = Column(String(40), nullable=False, default="SIMULATED_RECORDED")
    pickup_slot = Column(String(60), nullable=False, default="ASAP (Immediate)")
    pickup_otp = Column(String(8), nullable=True)
    total_amount = Column(Float, nullable=False)
    request_id = Column(String(64), nullable=True)

    created_at = Column(DateTime, nullable=False, default=utc_now, index=True)
    preparing_at = Column(DateTime, nullable=True)
    ready_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)

    student = relationship("User", back_populates="orders")
    canteen = relationship("Canteen", back_populates="orders")
    items = relationship("OrderItem", back_populates="order", cascade="all, delete-orphan")


class OrderItem(Base):
    __tablename__ = "order_items"

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(Integer, ForeignKey("orders.id"), nullable=False, index=True)
    menu_item_id = Column(Integer, ForeignKey("menu_items.id"), nullable=False)
    quantity = Column(Integer, nullable=False)
    unit_price = Column(Float, nullable=False)

    order = relationship("Order", back_populates="items")
    menu_item = relationship("MenuItem")


class GroupCart(Base):
    __tablename__ = "group_carts"

    id = Column(Integer, primary_key=True, index=True)
    join_code = Column(String(16), unique=True, index=True, nullable=False)
    canteen_id = Column(Integer, ForeignKey("canteens.id"), nullable=False)
    creator_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    is_closed = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, nullable=False, default=utc_now)

    canteen = relationship("Canteen")
    creator = relationship("User")
    items = relationship("GroupCartItem", back_populates="group_cart", cascade="all, delete-orphan")


class GroupCartItem(Base):
    __tablename__ = "group_cart_items"

    id = Column(Integer, primary_key=True, index=True)
    group_cart_id = Column(Integer, ForeignKey("group_carts.id"), nullable=False, index=True)
    menu_item_id = Column(Integer, ForeignKey("menu_items.id"), nullable=False)
    added_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    added_by_name = Column(String(100), nullable=False)
    quantity = Column(Integer, nullable=False, default=1)

    group_cart = relationship("GroupCart", back_populates="items")
    menu_item = relationship("MenuItem")
