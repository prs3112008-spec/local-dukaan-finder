export const INITIAL_SHOPKEEPER_ITEMS = [
  { name: "Milk", price: 33, unit: "500ml", status: "in_stock" },
  { name: "Bread", price: 45, unit: "pack", status: "in_stock" },
  { name: "Sugar", price: 46, unit: "1kg", status: "in_stock" },
  { name: "Eggs", price: 78, unit: "dozen", status: "low_stock" },
  { name: "Rice", price: 65, unit: "1kg", status: "in_stock" },
  { name: "Tea", price: 140, unit: "250g", status: "in_stock" },
  { name: "Oil", price: 145, unit: "1L", status: "in_stock" },
  { name: "Salt", price: 28, unit: "1kg", status: "in_stock" },
  { name: "Atta", price: 210, unit: "5kg", status: "in_stock" },
  { name: "Pulses", price: 135, unit: "1kg", status: "low_stock" },
  { name: "Biscuits", price: 30, unit: "pack", status: "in_stock" },
  { name: "Soap", price: 42, unit: "bar", status: "in_stock" },
  { name: "Shampoo", price: 185, unit: "bottle", status: "in_stock" },
  { name: "Masala", price: 75, unit: "100g", status: "in_stock" },
  { name: "Honey", price: 199, unit: "250g", status: "out_of_stock" }
];

export const INITIAL_KHATA_CUSTOMERS = [
  { id: 1, name: "Ramesh Bhai", phone: "9876543210", balance: 1500 },
  { id: 2, name: "Suresh Patel", phone: "9876543211", balance: 450 },
  { id: 3, name: "Amit Shah", phone: "9876543212", balance: 2300 },
  { id: 4, name: "Meena Kumari", phone: "9876543213", balance: 980 },
  { id: 5, name: "Brijesh Desai", phone: "9876543214", balance: 1200 }
];

export const BASE_STORES = [
  {
    id: 1,
    name: "Krishna Kirana Store",
    area: "Waghodia Road",
    phone: "919825011101",
    defaultDistance: "400m",
    rating: "4.8",
    address: "Waghodia Dabhoi Ring Road, Near Somatalav, Vadodara",
    lat: 22.2889,
    lng: 73.2321,
    items: [
      { name: "Milk", price: 33, unit: "500ml", status: "in_stock" },
      { name: "Bread", price: 45, unit: "pack", status: "in_stock" },
      { name: "Sugar", price: 46, unit: "1kg", status: "in_stock" },
      { name: "Rice", price: 62, unit: "1kg", status: "in_stock" },
      { name: "Tea", price: 135, unit: "250g", status: "low_stock" },
      { name: "Oil", price: 142, unit: "1L", status: "in_stock" }
    ]
  },
  {
    id: 2,
    name: "Sai Provision General Mart",
    area: "Somatalav",
    phone: "919825011102",
    defaultDistance: "1.1km",
    rating: "4.4",
    address: "Somatalav Cross Road, Vadodara",
    lat: 22.2835,
    lng: 73.2254,
    items: [
      { name: "Biscuits", price: 30, unit: "pack", status: "in_stock" },
      { name: "Milk", price: 34, unit: "500ml", status: "in_stock" },
      { name: "Tea", price: 145, unit: "250g", status: "in_stock" },
      { name: "Oil", price: 148, unit: "1L", status: "low_stock" },
      { name: "Soap", price: 40, unit: "bar", status: "in_stock" },
      { name: "Shampoo", price: 180, unit: "bottle", status: "in_stock" }
    ]
  },
  {
    id: 4,
    name: "Maa Durga Kirana",
    area: "Kareli Baug",
    phone: "919825011104",
    defaultDistance: "650m",
    rating: "4.6",
    address: "Shivaji Chowk, Kareli Baug, Vadodara",
    lat: 22.3088,
    lng: 73.1784,
    items: [
      { name: "Atta", price: 205, unit: "5kg", status: "in_stock" },
      { name: "Sugar", price: 45, unit: "1kg", status: "in_stock" },
      { name: "Salt", price: 28, unit: "1kg", status: "in_stock" },
      { name: "Tea", price: 140, unit: "250g", status: "in_stock" },
      { name: "Coffee", price: 160, unit: "100g", status: "low_stock" },
      { name: "Rice", price: 68, unit: "1kg", status: "in_stock" },
      { name: "Pulses", price: 130, unit: "1kg", status: "in_stock" }
    ]
  },
  {
    id: 5,
    name: "Shree Ganesh Provision",
    area: "Subhanpura",
    phone: "919825011105",
    defaultDistance: "900m",
    rating: "4.7",
    address: "Subhanpura Main Road, Vadodara",
    lat: 22.2961,
    lng: 73.1990,
    items: [
      { name: "Bread", price: 45, unit: "pack", status: "in_stock" },
      { name: "Butter", price: 58, unit: "100g", status: "in_stock" },
      { name: "Cheese", price: 125, unit: "200g", status: "low_stock" },
      { name: "Jam", price: 95, unit: "200g", status: "in_stock" },
      { name: "Biscuits", price: 35, unit: "pack", status: "in_stock" },
      { name: "Milk", price: 33, unit: "500ml", status: "in_stock" },
      { name: "Curd", price: 30, unit: "400g", status: "in_stock" }
    ]
  },
  {
    id: 6,
    name: "City Center Supermart",
    area: "Alkapuri",
    phone: "919825011106",
    defaultDistance: "1.4km",
    rating: "4.5",
    address: "Alkapuri Main Road, Vadodara",
    lat: 22.3155,
    lng: 73.1873,
    items: [
      { name: "Toothpaste", price: 95, unit: "150g", status: "in_stock" },
      { name: "Shampoo", price: 190, unit: "bottle", status: "in_stock" },
      { name: "Honey", price: 195, unit: "250g", status: "in_stock" },
      { name: "Masala", price: 80, unit: "100g", status: "in_stock" },
      { name: "Rice", price: 72, unit: "1kg", status: "in_stock" },
      { name: "Pulses", price: 140, unit: "1kg", status: "in_stock" },
      { name: "Pasta", price: 85, unit: "400g", status: "low_stock" }
    ]
  },
  {
    id: 7,
    name: "Navrang Kirana & Dairies",
    area: "Gotri",
    phone: "919825011107",
    defaultDistance: "500m",
    rating: "4.9",
    address: "Gotri Main Road, Vadodara",
    lat: 22.3015,
    lng: 73.1901,
    items: [
      { name: "Paneer", price: 95, unit: "200g", status: "in_stock" },
      { name: "Ghee", price: 590, unit: "1L", status: "in_stock" },
      { name: "Curd", price: 32, unit: "400g", status: "in_stock" },
      { name: "Milk", price: 33, unit: "500ml", status: "in_stock" },
      { name: "Dry Fruits", price: 320, unit: "250g", status: "low_stock" },
      { name: "Masala", price: 75, unit: "100g", status: "in_stock" }
    ]
  }
];
