// The menu is seed data in code for now. Prices here are the ONLY prices the
// server trusts — the browser sends item ids + quantities, never prices.
// To move this to a database later, see "Moving the menu to the database"
// in README.md. Prices are in whole rupees.
const MENU = [
  { id: 1, name: "Margherita Pizza", category: "Pizza", price: 249, emoji: "🍕", description: "Tomato, mozzarella, basil", veg: true },
  { id: 2, name: "Paneer Tikka Pizza", category: "Pizza", price: 299, emoji: "🍕", description: "Spiced paneer, onions, capsicum", veg: true },
  { id: 3, name: "Veg Burger", category: "Burgers", price: 149, emoji: "🍔", description: "Crispy patty, lettuce, mayo", veg: true },
  { id: 4, name: "Chicken Burger", category: "Burgers", price: 199, emoji: "🍔", description: "Juicy chicken, cheese, sauce", veg: false },
  { id: 5, name: "Veg Biryani", category: "Meals", price: 179, emoji: "🍛", description: "Fragrant rice with vegetables", veg: true },
  { id: 6, name: "Masala Dosa", category: "Meals", price: 99, emoji: "🥞", description: "Crisp dosa with potato filling", veg: true },
  { id: 7, name: "French Fries", category: "Sides", price: 89, emoji: "🍟", description: "Salted and crispy", veg: true },
  { id: 8, name: "Garlic Bread", category: "Sides", price: 109, emoji: "🥖", description: "Buttery, toasted, cheesy", veg: true },
  { id: 9, name: "Cold Coffee", category: "Drinks", price: 119, emoji: "🧋", description: "Thick and chilled", veg: true },
  { id: 10, name: "Fresh Lime Soda", category: "Drinks", price: 69, emoji: "🥤", description: "Sweet or salted", veg: true },
];

function findItem(id) {
  return MENU.find((item) => item.id === Number(id)) || null;
}

module.exports = { MENU, findItem };
