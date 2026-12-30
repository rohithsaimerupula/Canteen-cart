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
    db.flush()

    # 3. Seed 30+ realistic campus menu items across all 6 exact categories
    menu_seed = [
        # Main Block Canteen (11 items)
        (main_c.id, "Crispy Samosa (2 pcs)", "Snacks", 20.0, 42, True, True),
        (main_c.id, "Punugulu Plate", "Snacks", 25.0, 28, True, True),
        (main_c.id, "Masala Dosa", "Tiffins", 45.0, 24, True, True),
        (main_c.id, "Idli Sambar (3 pcs)", "Tiffins", 30.0, 35, True, True),
        (main_c.id, "Puri Bhaji", "Tiffins", 40.0, 4, True, True),  # Low stock alert
        (main_c.id, "Fresh Lime Soda", "Juice", 25.0, 30, True, True),
        (main_c.id, "South Indian Veg Meals", "Meals", 75.0, 22, True, True),
        (main_c.id, "Curd Rice Bowl", "Meals", 45.0, 18, True, True),
        (main_c.id, "Veg Fried Rice", "Fast Foods", 70.0, 16, True, True),
        (main_c.id, "Egg Noodles", "Fast Foods", 80.0, 14, True, False),
        (main_c.id, "Hyderabadi Chicken Biryani", "Biryani", 130.0, 15, True, False),
        (main_c.id, "Paneer Dum Biryani", "Biryani", 115.0, 3, True, True),  # Low stock alert

        # Sagara Block Food Court (11 items)
        (sagara_c.id, "Veg Puff", "Snacks", 22.0, 36, True, True),
        (sagara_c.id, "Mirchi Bajji (3 pcs)", "Snacks", 25.0, 20, True, True),
        (sagara_c.id, "Mysore Bonda (4 pcs)", "Tiffins", 35.0, 25, True, True),
        (sagara_c.id, "Onion Uttapam", "Tiffins", 50.0, 15, True, True),
        (sagara_c.id, "Mango Lassi", "Juice", 40.0, 22, True, True),
        (sagara_c.id, "Cold Coffee", "Juice", 45.0, 19, True, True),
        (sagara_c.id, "Executive Mini Thali", "Meals", 85.0, 20, True, True),
        (sagara_c.id, "Chapati & Paneer Curry", "Meals", 75.0, 4, True, True),  # Low stock alert
        (sagara_c.id, "Gobi Manchurian", "Fast Foods", 75.0, 18, True, True),
        (sagara_c.id, "Chicken Shawarma Roll", "Fast Foods", 95.0, 14, True, False),
        (sagara_c.id, "Chicken Fry Piece Biryani", "Biryani", 140.0, 12, True, False),

        # Juice & Snacks Corner (9 items)
        (juice_c.id, "Bread Omelette", "Snacks", 35.0, 24, True, False),
        (juice_c.id, "Grilled Cheese Sandwich", "Snacks", 50.0, 18, True, True),
        (juice_c.id, "Corn & Cheese Maggi", "Fast Foods", 55.0, 22, True, True),
        (juice_c.id, "Watermelon Fresh Juice", "Juice", 35.0, 34, True, True),
        (juice_c.id, "Pineapple Mint Juice", "Juice", 40.0, 26, True, True),
        (juice_c.id, "Oreo Thick Shake", "Juice", 60.0, 4, True, True),  # Low stock alert
        (juice_c.id, "Poha Bowl", "Tiffins", 30.0, 20, True, True),
        (juice_c.id, "Rajma Chawal Cup", "Meals", 65.0, 16, True, True),
        (juice_c.id, "Mini Veg Biryani Box", "Biryani", 90.0, 10, True, True),
    ]

    created_items = []
    for canteen_id, name, category, price, stock_qty, is_avail, is_veg in menu_seed:
        item = MenuItem(
            canteen_id=canteen_id,
            name=name,
            category=category,
            price=price,
            stock_qty=stock_qty,
            is_available=is_avail,
            is_veg=is_veg,
        )
        db.add(item)
        created_items.append(item)
    db.commit()
