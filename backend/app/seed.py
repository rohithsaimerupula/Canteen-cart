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

    real_items = [
        (main_c.id, "Idli", "Tiffins", 30.0, 40, True, "Lentils", "/static/assets/items/idli.svg"),
        (main_c.id, "Parota", "Tiffins", 40.0, 30, True, "Gluten (Wheat)", "/static/assets/items/parota.svg"),
        (main_c.id, "Vada", "Tiffins", 25.0, 35, True, "Lentils", "/static/assets/items/vada.svg"),
        (main_c.id, "Bonda", "Tiffins", 30.0, 30, True, "Gluten", "/static/assets/items/bonda.svg"),
        (main_c.id, "Chapati", "Tiffins", 35.0, 25, True, "Gluten (Wheat)", "/static/assets/items/chapati.svg"),
        (main_c.id, "Veg Meals", "Meals", 70.0, 30, True, "Dairy", "/static/assets/items/meals.svg"),
        (main_c.id, "Non-Veg Meals", "Meals", 110.0, 25, False, "Dairy", "/static/assets/items/nonveg_meals.svg"),
        (main_c.id, "Veg Puff", "Snacks", 20.0, 40, True, "Gluten", "/static/assets/items/puff.svg"),
        (main_c.id, "Non-Veg Puff", "Snacks", 30.0, 30, False, "Gluten, Egg", "/static/assets/items/puff.svg"),
        (main_c.id, "Samosa", "Snacks", 15.0, 50, True, "Gluten", "/static/assets/items/samosa.svg"),
        (main_c.id, "Veg Roll", "Snacks", 40.0, 25, True, "Gluten", "/static/assets/items/roll.svg"),
        (main_c.id, "Chicken Roll", "Snacks", 60.0, 20, False, "Gluten, Egg", "/static/assets/items/roll.svg"),
        (main_c.id, "Pastry Cake", "Snacks", 35.0, 20, True, "Dairy, Gluten", "/static/assets/items/cake.svg"),
        (main_c.id, "Chocolates", "Snacks", 20.0, 45, True, "Dairy, Soy", "/static/assets/items/chocolate.svg"),
        (main_c.id, "Cool Drinks", "Snacks", 20.0, 50, True, None, "/static/assets/items/cooldrink.svg"),
        (main_c.id, "Ice Cream", "Snacks", 30.0, 35, True, "Dairy", "/static/assets/items/icecream.svg"),
        (main_c.id, "Veg Fried Rice", "Fast Foods", 70.0, 25, True, "Soy", "/static/assets/items/fried_rice.svg"),
        (main_c.id, "Chicken Fried Rice", "Fast Foods", 95.0, 25, False, "Egg, Soy", "/static/assets/items/fried_rice.svg"),
        (main_c.id, "Veg Noodles", "Fast Foods", 70.0, 25, True, "Gluten, Soy", "/static/assets/items/noodles.svg"),
        (main_c.id, "Egg Noodles", "Fast Foods", 80.0, 20, False, "Egg, Gluten", "/static/assets/items/noodles.svg"),
        (main_c.id, "Chicken Noodles", "Fast Foods", 95.0, 20, False, "Egg, Gluten", "/static/assets/items/noodles.svg"),
        (main_c.id, "Fresh Fruit Juice", "Juice", 35.0, 35, True, None, "/static/assets/items/juice.svg"),
        (main_c.id, "Chocolate Milkshake", "Juice", 50.0, 25, True, "Dairy", "/static/assets/items/milkshake.svg"),
        (main_c.id, "Mango Milkshake", "Juice", 50.0, 25, True, "Dairy", "/static/assets/items/mango_shake.svg"),
        (sagara_c.id, "Biscuits Pack", "Snacks", 15.0, 50, True, "Gluten", "/static/assets/items/biscuits.svg"),
        (sagara_c.id, "Chocolates", "Snacks", 20.0, 50, True, "Dairy, Soy", "/static/assets/items/chocolate.svg"),
        (sagara_c.id, "Veg Puff", "Snacks", 20.0, 35, True, "Gluten", "/static/assets/items/puff.svg"),
        (sagara_c.id, "Egg Puff", "Snacks", 25.0, 30, False, "Gluten, Egg", "/static/assets/items/puff.svg"),
        (sagara_c.id, "Cup Cake & Pastry", "Snacks", 30.0, 25, True, "Dairy, Gluten", "/static/assets/items/cake.svg"),
        (sagara_c.id, "Stationary Items (Pen / Book)", "Snacks", 25.0, 40, True, None, "/static/assets/items/stationary.svg"),
        (juice_c.id, "Chicken Dum Biryani", "Biryani", 130.0, 30, False, "Dairy", "/static/assets/items/biryani.svg"),
        (juice_c.id, "Chicken Fry Biryani", "Biryani", 140.0, 25, False, "Dairy", "/static/assets/items/biryani.svg"),
        (juice_c.id, "Veg Biryani", "Biryani", 90.0, 25, True, "Dairy", "/static/assets/items/veg_biryani.svg"),
        (juice_c.id, "Veg Noodles", "Fast Foods", 70.0, 25, True, "Gluten, Soy", "/static/assets/items/noodles.svg"),
        (juice_c.id, "Chicken Noodles", "Fast Foods", 95.0, 25, False, "Egg, Gluten", "/static/assets/items/noodles.svg"),
        (juice_c.id, "Veg Manchuria", "Fast Foods", 75.0, 25, True, "Gluten, Soy", "/static/assets/items/manchuria.svg"),
        (juice_c.id, "Chicken Manchuria", "Fast Foods", 100.0, 20, False, "Gluten, Soy", "/static/assets/items/manchuria.svg"),
    ]
    for cid, name, cat, price, stock, is_veg, allergens, img in real_items:
        db.add(MenuItem(
            canteen_id=cid, name=name, category=cat, price=price,
            stock_qty=stock, is_available=True, is_veg=is_veg, allergens=allergens,
            image_url=img
        ))
    db.commit()
