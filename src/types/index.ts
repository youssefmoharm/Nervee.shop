export type Size = string;

export type Badge = 'NEW' | 'BEST SELLER' | 'LIMITED' | 'SALE' | 'RESTOCKED' | null;

export interface ProductColor {
  name: string;
  hex: string;
  image: string;
  hoverImage?: string;
}

export interface ProductVariantAvailability {
  size: Size;
  inStock: boolean;
  /** Real stock quantity when available (e.g. admin contexts); undefined on storefront view reads */
  stock?: number;
  /** Storefront: exactly one piece of this size is left ("Only 1 left"). */
  lastOne?: boolean;
}

export interface Product {
  id: string;
  slug: string;
  name: string;
  category: Category;
  collectionId?: string | null;
  price: number;
  compareAtPrice?: number;
  currency: 'EGP';
  colors: ProductColor[];
  sizes: ProductVariantAvailability[];
  badge: Badge;
  description: string;
  material: string;
  care: string[];
  gallery: string[];
  /** Admin-written alt text keyed by image URL */
  imageAlts?: Record<string, string>;
  isBestSeller: boolean;
  createdAt: string;
  fitNotes?: string;
  /** Product-level low stock threshold when inventory data is present */
  lowStockThreshold?: number;
  /** Server-computed (product_stock_status): min stock <= threshold */
  isLowStock?: boolean;
}

export type Category =
  | 'T-Shirts'
  | 'Cardigans'
  | 'Pants'
  | 'Denim'
  | 'Tops'
  | 'Jackets'
  | 'Caps'
  | 'Accessories';

export interface Collection {
  id: string;
  name: string;
  tagline: string;
  description: string;
  image: string;
}

export interface CartLine {
  productId: string;
  name: string;
  slug: string;
  image: string;
  price: number;
  color: string;
  size: Size;
  quantity: number;
  /** Product category — carried for analytics (add_to_cart / purchase items). */
  category?: string;
}

export interface WishlistItem {
  productId: string;
  name: string;
  slug: string;
  image: string;
  price: number;
  /** Product category — carried for analytics (add_to_wishlist). */
  category?: string;
}

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
  role: string;
  createdAt: string;
}

export interface Order {
  id: string;
  customerId: string;
  status: string;
  items: CartLine[];
  subtotal: number;
  shippingFee: number;
  discount: number;
  total: number;
  paymentMethod: string;
  paymentStatus: string;
  shippingAddress: {
    street: string;
    city: string;
    governorate: string;
    phone: string;
  };
  createdAt: string;
  updatedAt: string;
}

// Only sorts backed by real product data: created_at, price and is_best_seller.
// There is no `featured` flag in the schema, so no featured sort is offered.
export type SortOption = 'newest' | 'price-asc' | 'price-desc' | 'best-selling';

export interface GuestOrder {
  id: string;
  email: string;
  order_number: string;
  verification_token: string;
  status?: string;
  created_at: string;
}

export interface ProductReview {
  id: string;
  productId: string;
  customerId: string;
  rating: number;
  title: string;
  comment?: string;
  photos?: string[];
  helpfulCount?: number;
  verified: boolean;
  createdAt: string;
  customerName?: string;
}

export interface ProductReviewStats {
  productId: string;
  reviewCount: number;
  averageRating: number;
}

export interface Customer {
  id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  createdAt: string;
}

export interface Cart {
  id: string;
  customerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface CartItem {
  id: string;
  cartId: string;
  productId: string;
  color: string;
  size: Size;
  quantity: number;
  createdAt: string;
}

export interface AdminUser {
  userId: string;
  /** Role key from admin_roles (migration 078), e.g. super_admin, store_manager. */
  role: string;
  createdAt: string;
}

export interface AbandonedCart {
  id: string;
  userId?: string;
  email: string;
  phone?: string;
  items: CartLine[];
  total: number;
  createdAt: number;
  firstReminderAt?: number;
  secondReminderAt?: number;
  smsReminderAt?: number;
  recoveredAt?: number;
  cartRecoveryCode?: string;
}
