"""Auto-seeder for Smart Canteen Hub (runs automatically when DB is empty)."""

from datetime import timedelta
import random
from sqlalchemy.orm import Session

from .auth import hash_password
from .models import Canteen, MenuItem, Order, OrderItem, User, utc_now


def seed_database(db: Session) -> None:
    """Seed 3 campus canteens, demo users, 30+ menu items, and 7-day order history."""
    if db.query(Canteen).count() > 0:
        return

    # 1. Seed 3 realistic VIIT campus canteens
    canteens = [
        Canteen(
            name="Annapurna Canteen (Main Block)",
            location="Ground Floor, Main Academic Block",
            is_open=True,
        ),
        Canteen(
            name="Dharithri Block Canteen",
            location="Dharithri Block Courtyard",
            is_open=True,
        ),
        Canteen(
            name="Food Bites",
            location="Near Central Library & Lawn",
            is_open=True,
        ),
    ]
    db.add_all(canteens)
    db.flush()

    main_c, sagara_c, juice_c = canteens

    # 2. Seed Demo Student + 3 Canteen Admins (one per canteen)
    demo_student = User(
        name="Aarav Sharma (Student)",
        email="student@viit.edu",
        role="student",
        canteen_id=None,
        password_hash=hash_password("student123"),
    )
    admin_main = User(
        name="Annapurna Canteen Manager",
        email="admin.annapurna@gmail.com",
        role="canteen_admin",
        canteen_id=main_c.id,
        password_hash=hash_password("Rohithsai123"),
    )
    admin_sagara = User(
        name="Dharithri Block Manager",
        email="admin.dharithri@gmail.com",
        role="canteen_admin",
        canteen_id=sagara_c.id,
        password_hash=hash_password("Rohithsai123"),
    )
    admin_juice = User(
        name="Food Bites Manager",
        email="admin.foodbites@gmail.com",
        role="canteen_admin",
        canteen_id=juice_c.id,
        password_hash=hash_password("Rohithsai123"),
    )
    db.add_all([demo_student, admin_main, admin_sagara, admin_juice])
    db.commit()
