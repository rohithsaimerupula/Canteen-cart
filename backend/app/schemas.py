"""Pydantic schemas and strict validation for Smart Canteen Hub."""

from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

CategoryLiteral = Literal[
    "Snacks",
    "Tiffins",
    "Juice",
    "Meals",
    "Fast Foods",
    "Biryani",
]

OrderStatusLiteral = Literal[
    "Placed",
    "Preparing",
    "Ready",
    "Completed",
    "Cancelled",
]


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    email: str = Field(..., min_length=5, max_length=150)
    password: str = Field(..., min_length=4, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if "@" not in cleaned or "." not in cleaned.split("@")[-1]:
            raise ValueError("Enter a valid campus email address")
        return cleaned


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=150)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower()


class GoogleAuthRequest(BaseModel):
    access_token: str = Field(..., min_length=10)


class UserOut(BaseModel):
    id: int
    name: str
    email: str
    role: str
    canteen_id: Optional[int] = None
    canteen_name: Optional[str] = None


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class CanteenOut(BaseModel):
    id: int
    name: str
    location: str
    is_open: bool
    active_orders: int = 0
    estimated_wait_mins: int = 2
    available_items: int = 0


class MenuItemCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    category: CategoryLiteral
    price: float = Field(..., gt=0, le=5000)
    stock_qty: int = Field(..., ge=0, le=10000)
    is_available: bool = True
    is_veg: bool = True
    allergens: Optional[str] = Field(default=None, max_length=200)
    is_rescue: bool = False
    rescue_price: Optional[float] = Field(default=None, gt=0, le=5000)
    image_url: Optional[str] = Field(default=None, max_length=500)


class MenuItemUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    category: Optional[CategoryLiteral] = None
    price: Optional[float] = Field(default=None, gt=0, le=5000)
    stock_qty: Optional[int] = Field(default=None, ge=0, le=10000)
    is_available: Optional[bool] = None
    is_veg: Optional[bool] = None
    allergens: Optional[str] = Field(default=None, max_length=200)
    is_rescue: Optional[bool] = None
    rescue_price: Optional[float] = Field(default=None, gt=0, le=5000)
    image_url: Optional[str] = Field(default=None, max_length=500)


class MenuItemOut(BaseModel):
    id: int
    canteen_id: int
    canteen_name: str
    name: str
    category: str
    price: float
    effective_price: float
    stock_qty: int
    is_available: bool
    is_veg: bool
    allergens: Optional[str] = None
    is_rescue: bool = False
    rescue_price: Optional[float] = None
    image_url: Optional[str] = None
    is_quick_grab: bool = False


class OrderItemInput(BaseModel):
    menu_item_id: int = Field(..., gt=0)
    quantity: int = Field(..., ge=1, le=50)


class OrderCreateRequest(BaseModel):
    canteen_id: int = Field(..., gt=0)
    items: List[OrderItemInput] = Field(..., min_length=1, max_length=30)
    pickup_slot: str = Field(default="ASAP (Immediate)", max_length=60)
    request_id: Optional[str] = Field(default=None, max_length=64)


class OrderStatusUpdateRequest(BaseModel):
    status: OrderStatusLiteral
    otp: Optional[str] = Field(default=None, max_length=8)
    qr_verified: bool = False


class OrderItemOut(BaseModel):
    id: int
    menu_item_id: int
    item_name: str
    category: str
    quantity: int
    unit_price: float
    line_total: float


class OrderOut(BaseModel):
    id: int
    token_code: str
    student_id: int
    student_name: str
    canteen_id: int
    canteen_name: str
    status: str
    payment_mode: str
    pickup_slot: str = "ASAP (Immediate)"
    pickup_otp: Optional[str] = None
    payment_label: str = "Simulated / Recorded Payment — No Live Charge"
    total_amount: float
    orders_ahead: int = 0
    created_at: datetime
    preparing_at: Optional[datetime] = None
    ready_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    items: List[OrderItemOut]


class DailyTrendPoint(BaseModel):
    date_label: str
    orders_count: int
    revenue: float


class DemandAdvisorItem(BaseModel):
    menu_item_id: int
    name: str
    category: str
    stock_qty: int
    sold_today: int
    flag: str
    advice: str


class AdminAnalyticsOut(BaseModel):
    canteen_id: int
    canteen_name: str
    today_orders: int
    today_revenue: float
    weekly_orders: int
    weekly_revenue: float
    top_category: str
    avg_prep_mins: float
    low_stock_items: List[MenuItemOut]
    weekly_trend: List[DailyTrendPoint]
    demand_advisor: List[DemandAdvisorItem]
    ready_tokens: List[str]


class GroupCreateRequest(BaseModel):
    canteen_id: int = Field(..., gt=0)


class GroupAddItemRequest(BaseModel):
    menu_item_id: int = Field(..., gt=0)
    quantity: int = Field(default=1, ge=1, le=20)


class GroupItemOut(BaseModel):
    id: int
    menu_item_id: int
    item_name: str
    unit_price: float
    quantity: int
    added_by_name: str


class GroupCartOut(BaseModel):
    id: int
    join_code: str
    canteen_id: int
    canteen_name: str
    creator_id: int
    is_closed: bool
    total_amount: float
    items: List[GroupItemOut]


class GroupCheckoutRequest(BaseModel):
    pickup_slot: str = Field(default="ASAP (Immediate)", max_length=60)


class QrVerifyRequest(BaseModel):
    qr_payload: str = Field(..., min_length=2, max_length=200)
