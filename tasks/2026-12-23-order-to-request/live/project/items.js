// An item: { name, price, count }. Prices are whole cents.
export function total(items) {
  return items.reduce((sum, item) => sum + item.price * item.count, 0);
}

// 10 percent off from 5000 cents on, rounded to the nearest cent.
export function discounted(items) {
  const sum = total(items);
  return sum >= 5000 ? Math.round(sum * 0.9) : sum;
}
