import { useEffect, useRef, useState, type FormEvent } from 'react';
import { safeImageSrc } from '../lib/images';
import { Link, useNavigate } from 'react-router-dom';
import { Check, ChevronLeft, Loader2, Truck, DollarSign, Package } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import type { CartLine } from '../types';
import { orderService } from '../services/orderService';
import { discountService, type DiscountCode } from '../services/discountService';
import { useDiscountRevalidation } from '../hooks/useDiscountRevalidation';
import { storefrontEvents } from '../lib/firstPartyEvents';
import { useSEO } from '../lib/seo';
import { useToast } from '../context/ToastContext';
import { EGYPT_GOVERNORATES } from '../data/governorates';
import { ecommerce, trackCoupon, type EcommerceItem } from '../lib/analytics';
import { estimateShippingCost, getCheckoutSummary } from '../lib/checkout';
import {
  validateEgyptianPhone,
  validateEgyptianPostalCode,
  validateGovernorate,
  validateCity,
  validateAddress,
  validateEmail,
} from '../lib/egyptianValidation';
import {
  loadCheckoutSession,
  saveCheckoutSession,
  clearCheckoutSession,
} from '../lib/checkoutSessionManager';
import { formatEGP } from '../lib/format';
import { useI18n } from '../lib/i18n';
import EmptyState from '../components/ui/EmptyState';
import PolicyNotes from '../components/product/PolicyNotes';
import { DELIVERY_WINDOW } from '../lib/storePolicies';

type Step = 1 | 2 | 3 | 4 | 5;

const steps = ['Information', 'Shipping', 'Delivery & Payment', 'Review', 'Confirmation'] as const;

/** Cart lines → GA4 `items[]`, carrying category and variant for every event. */
function toEcommerceItems(lines: readonly CartLine[]): EcommerceItem[] {
  return lines.map(l => ({
    item_id: l.productId,
    item_name: l.name,
    item_category: l.category,
    item_variant: l.color ? `${l.color} / ${l.size}` : l.size,
    price: l.price,
    quantity: l.quantity,
  }));
}

interface FormState {
  email: string | undefined;
  firstName: string;
  lastName: string;
  phone: string;
  address: string;
  city: string;
  governorate: string;
  postal: string;
  delivery: 'standard' | 'express';
  paymentMethod: 'cod' | 'card';
  discountCode: string;
}

const initialForm: FormState = {
  email: '',
  firstName: '',
  lastName: '',
  phone: '',
  address: '',
  city: '',
  governorate: '',
  postal: '',
  delivery: 'standard',
  paymentMethod: 'cod',
  discountCode: '',
};

export default function Checkout() {
  const { t } = useI18n();
  useSEO({
    title: 'Checkout | NERVE',
    description:
      'Complete your NERVE order. Cash on delivery across Egypt — payment is due to the courier when your order arrives.',
    robots: 'noindex, nofollow',
  });
  const navigate = useNavigate();
  const { lines, subtotal, clear, restoreLines } = useCart();
  const { user } = useAuth();

  // Restore checkout session if available
  const session = loadCheckoutSession();
  const [step, setStep] = useState<Step>(() => (session?.checkoutStep as Step) || 1);
  const [form, setForm] = useState<FormState>(() => ({
    ...initialForm,
    ...(session?.formState || {}),
  }));
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [placeDetails, setPlaceDetails] = useState<string[] | null>(null);
  const [orderNumber, setOrderNumber] = useState('');
  const [confirmedOrder, setConfirmedOrder] = useState<{
    orderNumber: string;
    total: number;
    subtotal: number;
    shipping: number;
    discount: number;
  } | null>(null);
  const [applyingDiscount, setApplyingDiscount] = useState(false);
  const { showToast } = useToast();
  const [appliedDiscount, setAppliedDiscount] = useState<{
    code: string;
    discount: DiscountCode;
  } | null>(() => session?.appliedDiscount || null);

  // Pre-fill email from user if authenticated, and disable editing
  useEffect(() => {
    if (user?.email) {
      setForm(f => ({ ...f, email: user.email }));
    }
  }, [user]);

  // Persist checkout state to localStorage whenever it changes
  useEffect(() => {
    if (step === 5) return;
    saveCheckoutSession({
      cartLines: lines,
      formState: form,
      appliedDiscount,
      promoCode: appliedDiscount?.code ?? null,
      discountAmount: appliedDiscount
        ? discountService.calculateDiscount(appliedDiscount.discount, subtotal)
        : null,
      checkoutStep: step,
    });
  }, [form, appliedDiscount, step, lines, subtotal]);

  // FLOW-06: guest carts only survive in sessionStorage, so a closed tab can
  // leave an empty cart next to a saved checkout session. Restore the session's
  // cart lines once on mount when the live cart is empty; restoreLines refuses
  // to overwrite a cart that already has items.
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const saved = session?.cartLines;
    if (lines.length === 0 && saved && saved.length > 0) {
      restoreLines(saved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fire begin_checkout once per checkout attempt. The guard is a ref rather
  // than a mount-only effect because the cart can be restored from the saved
  // session *after* mount (FLOW-06) — an empty `[]` effect would then miss it.
  const beginCheckoutFired = useRef(false);
  useEffect(() => {
    if (beginCheckoutFired.current || lines.length === 0 || step >= 5) return;
    beginCheckoutFired.current = true;
    ecommerce.beginCheckout(subtotal, toEcommerceItems(lines), appliedDiscount?.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, step]);

  // Email field should be disabled for authenticated users
  const isEmailDisabled = !!user?.email;

  const set = (key: keyof FormState, value: string) => setForm(f => ({ ...f, [key]: value }));

  const shippingCost = estimateShippingCost(subtotal, form.delivery);
  const { total, vatAmount } = getCheckoutSummary(subtotal, form.delivery);

  // Calculate final amount with discount
  const discountAmount = appliedDiscount
    ? discountService.calculateDiscount(appliedDiscount.discount, subtotal)
    : 0;
  const finalTotal = total - discountAmount;

  const validateStep1 = () => {
    const e: typeof errors = {};
    const emailResult = validateEmail(form.email ?? '');
    if (!emailResult.valid) e.email = emailResult.error || 'Enter a valid email.';
    if (!form.firstName.trim()) e.firstName = 'Required.';
    if (!form.lastName.trim()) e.lastName = 'Required.';

    const phoneResult = validateEgyptianPhone(form.phone);
    if (!phoneResult.valid) e.phone = phoneResult.error || 'Enter a valid phone number.';

    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleApplyDiscount = async (e: FormEvent) => {
    e.preventDefault();

    if (!form.discountCode.trim()) {
      showToast(t('Please enter a discount code'), 'error', 3000);
      return;
    }

    setApplyingDiscount(true);
    try {
      const result = await discountService.validate(
        form.discountCode.trim(),
        subtotal,
        discountService.toItems(lines),
      );

      if (!result.valid || !result.discount) {
        trackCoupon('apply', form.discountCode.trim(), { status: 'invalid' });
        showToast(result.error || t('Please check your code and try again'), 'error', 3000);
        setAppliedDiscount(null);
        return;
      }

      setAppliedDiscount({
        code: result.discount.code,
        discount: result.discount,
      });
      const discountAmt = discountService.calculateDiscount(result.discount, subtotal);
      saveCheckoutSession({
        appliedDiscount: {
          code: result.discount.code,
          discount: result.discount,
        },
        promoCode: result.discount.code,
        discountAmount: discountAmt,
      });
      trackCoupon('apply', result.discount.code, {
        status: 'applied',
        discount_amount: discountAmt,
      });
      showToast(`${t('You saved')} ${formatEGP(discountAmt)}`, 'success', 3000);
    } catch (error) {
      trackCoupon('apply', form.discountCode.trim(), { status: 'error' });
      throw error;
    } finally {
      setApplyingDiscount(false);
    }
  };

  // Restricted codes: refresh the eligible amount when the cart changes.
  useDiscountRevalidation(appliedDiscount?.discount, lines, subtotal, result => {
    if (result.valid && result.discount) {
      setAppliedDiscount({ code: result.discount.code, discount: result.discount });
    } else {
      setAppliedDiscount(null);
      setForm(f => ({ ...f, discountCode: '' }));
      showToast(result.error || t('Order total has been updated'), 'error', 3000);
    }
  });

  const handleRemoveDiscount = () => {
    if (appliedDiscount) {
      trackCoupon('remove', appliedDiscount.code, { status: 'applied' });
    }
    setAppliedDiscount(null);
    setForm(f => ({ ...f, discountCode: '' }));
    saveCheckoutSession({ appliedDiscount: null, promoCode: null, discountAmount: null });
    showToast(t('Order total has been updated'), 'success', 3000);
  };

  const validateStep2 = () => {
    const e: typeof errors = {};
    const addressResult = validateAddress(form.address);
    if (!addressResult.valid) e.address = addressResult.error || 'Required.';
    const cityResult = validateCity(form.city);
    if (!cityResult.valid) e.city = cityResult.error || 'Required.';
    const govResult = validateGovernorate(form.governorate);
    if (!govResult.valid) e.governorate = govResult.error || 'Required.';
    if (form.postal) {
      const postalResult = validateEgyptianPostalCode(form.postal);
      if (!postalResult.valid) e.postal = postalResult.error!;
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const placeOrder = async () => {
    if (placing) return;
    setPlaceError(null);
    setPlaceDetails(null);
    // Set placing immediately to prevent double-click before any async work
    setPlacing(true);

    const { order, error, details } = await orderService.placeOrder(
      {
        email: form.email ?? '',
        firstName: form.firstName,
        lastName: form.lastName,
        phone: form.phone,
        address: form.address,
        city: form.city,
        governorate: form.governorate,
        postalCode: form.postal || undefined,
        deliveryMethod: form.delivery,
        paymentMethod: 'cod',
        discountCode: appliedDiscount ? appliedDiscount.code : undefined,
      },
      lines,
    );

    if (error || !order) {
      setPlacing(false);
      setPlaceError(
        error ?? t('We could not place your order. Please check your connection and try again.'),
      );
      // Field-level server messages (e.g. sold-out line, quantity cap)
      // shown inline instead of only in the generic toast (AUDIT FLOW-04).
      setPlaceDetails(details && details.length > 0 ? details : null);
      return;
    }

    // SMS notification is disabled until a real provider is integrated.
    // The mock implementation just logged to console — skip the call entirely.

    setOrderNumber(order.order_number);
    // Capture server-authoritative totals before cart clear (confirmation screen).
    setConfirmedOrder({
      orderNumber: order.order_number,
      total: order.total,
      subtotal: order.subtotal,
      shipping: order.shipping_cost,
      discount: order.discount_amount,
    });
    setPlacing(false);
    setStep(5);

    // Purchase carries the server-authoritative totals plus the full line
    // detail. `ecommerce.purchase` refuses to report a transaction ID that the
    // persistent ledger has already seen, so refreshing the confirmation view
    // or re-running this path can never double-count revenue.
    // First-party purchase event keyed by the order's id; the server checks the
    // order exists, values it from the order, and records it once.
    storefrontEvents.purchase(order.id);
    ecommerce.purchase(order.order_number, order.total, toEcommerceItems(lines), {
      coupon: appliedDiscount?.code,
      shipping_tier: form.delivery,
      payment_type: form.paymentMethod,
    });

    // Clear checkout session and cart on successful order
    clearCheckoutSession();
    clear();
  };

  const next = (e: FormEvent) => {
    e.preventDefault();
    if (step === 1 && !validateStep1()) return;
    if (step === 2 && !validateStep2()) return;
    if (step === 2) {
      // Shipping address submitted. The delivery *tier* is only chosen on the
      // next step, so it is intentionally omitted here.
      ecommerce.addShippingInfo(finalTotal, toEcommerceItems(lines));
      setErrors({});
      setStep(3);
      return;
    }
    if (step === 3) {
      ecommerce.addPaymentInfo(
        finalTotal,
        toEcommerceItems(lines),
        form.delivery,
        form.paymentMethod,
        appliedDiscount?.code,
      );
      setErrors({});
      setStep(4);
      return;
    }
    if (step === 4) {
      if (placing) return;
      void placeOrder();
      return;
    }
    setErrors({});
    setStep(s => (s + 1) as Step);
  };

  const back = () => setStep(s => Math.max(1, s - 1) as Step);

  if (lines.length === 0 && step !== 5) {
    return (
      <div className="bg-white text-navy min-h-screen pt-32 px-5" data-testid="empty-cart">
        <div className="mx-auto max-w-xl">
          <EmptyState
            title={t('Your bag is empty')}
            body={t('Add a piece before checking out — payment is cash on delivery across Egypt.')}
            actionLabel={t('Continue Shopping')}
            onAction={() => navigate('/shop')}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white text-navy min-h-screen pt-24 md:pt-28 px-5 md:px-8 pb-24">
      <div className="mx-auto max-w-5xl">
        {/* Session recovery banner - only show when there's actual checkout progress */}
        {(() => {
          const savedLines = session?.cartLines?.length ?? 0;
          const hasFormProgress = Object.values(session?.formState ?? {}).some(
            v => v !== '' && v !== undefined && v !== 'standard' && v !== 'cod',
          );
          return session &&
            step < 5 &&
            (session.checkoutStep > 1 || hasFormProgress || savedLines > 0) ? (
            <div className="mb-6 p-4 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800 flex items-start gap-3">
              <span className="text-lg">ℹ️</span>
              <div>
                <p className="font-semibold">{t('Your checkout was saved')}</p>
                <p className="text-xs text-blue-700 mt-1">
                  {savedLines > 0
                    ? `${t('We recovered your cart and form data.')} `
                    : `${t('We saved your form and order details.')} `}
                  {t("You're on step")} {step} {t('of 4.')}
                </p>
              </div>
            </div>
          ) : null;
        })()}

        {step !== 4 && (
          <>
            <Link
              to="/cart"
              className="inline-flex items-center gap-1 text-sm text-navy/60 hover:text-navy mb-6"
            >
              <ChevronLeft size={16} /> {t('Back to bag')}
            </Link>
            <div className="flex items-center gap-2 mb-10 overflow-x-auto">
              {steps.slice(0, 4).map((label, i) => (
                <div key={label} className="flex items-center gap-2 flex-shrink-0">
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold ${
                      step > i + 1
                        ? 'bg-navy text-white'
                        : step === i + 1
                        ? 'border-2 border-navy'
                        : 'border border-navy/20 text-navy/60'
                    }`}
                  >
                    {step > i + 1 ? <Check size={13} /> : i + 1}
                  </div>
                  <span
                    className={`text-xs nv-eyebrow ${
                      step === i + 1 ? 'text-navy' : 'text-navy/60'
                    }`}
                    aria-current={step === i + 1 ? 'step' : undefined}
                  >
                    {t(label)}
                  </span>
                  {i < 3 && <div className="w-6 md:w-10 h-px bg-navy/15" />}
                </div>
              ))}
            </div>
          </>
        )}

        <div className="grid md:grid-cols-3 gap-12">
          <form onSubmit={next} className="md:col-span-2" data-testid="checkout-form">
            {step === 1 && (
              <div className="space-y-5">
                <h2 className="nv-heading text-3xl mb-4">{t('Customer Information')}</h2>
                <div className="rounded-2xl border border-navy/10 bg-mist/20 p-4 text-sm text-navy/70">
                  {t(
                    'We keep your information secure and only use it to fulfill your order and send delivery updates.',
                  )}
                </div>
                <Field label="Email" error={errors.email} errorId="email-error">
                  <input
                    id="email"
                    autoComplete="email"
                    type="email"
                    value={form.email ?? ''}
                    onChange={e => set('email', e.target.value)}
                    disabled={isEmailDisabled}
                    className={inputCls(!!errors.email) + (isEmailDisabled ? ' opacity-60' : '')}
                    placeholder="you@email.com"
                    data-testid="email-input"
                    aria-required="true"
                    aria-describedby={errors.email ? 'email-error' : undefined}
                  />
                </Field>
                <div className="grid md:grid-cols-2 gap-3 md:gap-4">
                  <Field label="First Name" error={errors.firstName} errorId="firstName-error">
                    <input
                      id="firstName"
                      autoComplete="given-name"
                      value={form.firstName}
                      onChange={e => set('firstName', e.target.value)}
                      className={inputCls(!!errors.firstName)}
                      data-testid="firstName-input"
                      aria-required="true"
                      aria-describedby={errors.firstName ? 'firstName-error' : undefined}
                    />
                  </Field>
                  <Field label="Last Name" error={errors.lastName} errorId="lastName-error">
                    <input
                      id="lastName"
                      autoComplete="family-name"
                      value={form.lastName}
                      onChange={e => set('lastName', e.target.value)}
                      className={inputCls(!!errors.lastName)}
                      data-testid="lastName-input"
                      aria-required="true"
                      aria-describedby={errors.lastName ? 'lastName-error' : undefined}
                    />
                  </Field>
                </div>
                <Field label="Phone" error={errors.phone} errorId="phone-error">
                  <input
                    id="phone"
                    autoComplete="tel"
                    value={form.phone}
                    onChange={e => set('phone', e.target.value)}
                    className={inputCls(!!errors.phone)}
                    placeholder="+20 1xx xxx xxxx"
                    data-testid="phone-input"
                    aria-required="true"
                    aria-describedby={errors.phone ? 'phone-error' : undefined}
                  />
                </Field>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <h2 className="nv-heading text-3xl mb-4">{t('Shipping Address')}</h2>
                <div className="rounded-2xl border border-navy/10 bg-mist/20 p-4 text-sm text-navy/70">
                  {t(
                    'We currently deliver across Egypt with the fastest available option for your governorate.',
                  )}
                </div>
                <Field label="Address" error={errors.address} errorId="address-error">
                  <input
                    id="address"
                    autoComplete="street-address"
                    value={form.address}
                    onChange={e => set('address', e.target.value)}
                    className={inputCls(!!errors.address)}
                    placeholder={t('Street, building, apartment')}
                    data-testid="address-input"
                    aria-required="true"
                    aria-describedby={errors.address ? 'address-error' : undefined}
                  />
                </Field>
                <div className="grid md:grid-cols-2 gap-3 md:gap-4">
                  <Field label="City" error={errors.city} errorId="city-error">
                    <input
                      id="city"
                      autoComplete="address-level2"
                      value={form.city}
                      onChange={e => set('city', e.target.value)}
                      className={inputCls(!!errors.city)}
                      data-testid="city-input"
                      aria-required="true"
                      aria-describedby={errors.city ? 'city-error' : undefined}
                    />
                  </Field>
                  <Field label="Governorate" error={errors.governorate} errorId="governorate-error">
                    <select
                      id="governorate"
                      data-testid="governorate-select"
                      value={form.governorate}
                      onChange={e => set('governorate', e.target.value)}
                      className={inputCls(!!errors.governorate)}
                      aria-required="true"
                      aria-describedby={errors.governorate ? 'governorate-error' : undefined}
                    >
                      <option value="">{t('Select governorate')}</option>
                      {EGYPT_GOVERNORATES.map(g => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Field label="Postal Code (optional)">
                  <input
                    id="postal"
                    autoComplete="postal-code"
                    value={form.postal}
                    onChange={e => set('postal', e.target.value)}
                    className={inputCls(!!errors.postal)}
                    data-testid="postal-input"
                  />
                  {errors.postal && (
                    <p className="mt-1 text-xs text-red-600" role="alert">
                      {errors.postal}
                    </p>
                  )}
                </Field>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-5">
                <h2 className="nv-heading text-3xl mb-4">{t('Delivery & Payment')}</h2>
                <div className="rounded-2xl border border-navy/10 bg-mist/20 p-4 text-sm text-navy/70">
                  {t(
                    'Choose your delivery speed and preferred payment method. We deliver across Egypt with the fastest available option for your governorate.',
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-medium text-navy mb-3">{t('Delivery Method')}</h3>
                  <div className="space-y-2">
                    <label className="flex items-center gap-3 p-4 border border-navy/20 rounded-lg hover:border-navy/50 cursor-pointer transition-colors">
                      <input
                        type="radio"
                        name="delivery"
                        value="standard"
                        checked={form.delivery === 'standard'}
                        onChange={e => set('delivery', e.target.value as 'standard' | 'express')}
                        className="w-4 h-4 text-navy"
                      />
                      <div className="flex-1">
                        <p className="font-medium text-navy">{t('Standard Delivery')}</p>
                        <p className="text-xs text-navy/60">{t(DELIVERY_WINDOW)}</p>
                      </div>
                      <span className="text-sm font-semibold text-navy">
                        {formatEGP(estimateShippingCost(subtotal, 'standard'))}
                      </span>
                    </label>
                    <label className="flex items-center gap-3 p-4 border border-navy/20 rounded-lg hover:border-navy/50 cursor-pointer transition-colors">
                      <input
                        type="radio"
                        name="delivery"
                        value="express"
                        checked={form.delivery === 'express'}
                        onChange={e => set('delivery', e.target.value as 'standard' | 'express')}
                        className="w-4 h-4 text-navy"
                      />
                      <div className="flex-1">
                        <p className="font-medium text-navy">{t('Express Delivery')}</p>
                        <p className="text-xs text-navy/60">{t('1-2 business days')}</p>
                      </div>
                      <span className="text-sm font-semibold text-navy">
                        {formatEGP(estimateShippingCost(subtotal, 'express'))}
                      </span>
                    </label>
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-medium text-navy mb-3">{t('Payment Method')}</h3>
                  <div className="space-y-2">
                    <label className="flex items-center gap-3 p-4 border-2 border-navy rounded-lg bg-mist/30 cursor-pointer">
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="cod"
                        checked
                        readOnly
                        className="w-4 h-4 text-navy"
                      />
                      <div className="flex-1 flex items-start gap-3">
                        <DollarSign size={18} className="text-navy mt-0.5 flex-shrink-0" />
                        <div>
                          <p className="font-medium text-navy">{t('Cash on Delivery')}</p>
                          <p className="text-xs text-navy/60">
                            {t('Pay to the courier when your order arrives')}
                          </p>
                        </div>
                      </div>
                    </label>
                  </div>
                  <p className="text-xs text-navy/60 mt-2">
                    {t('Online card payment is not available — every order is cash on delivery.')}
                  </p>
                </div>

                <div className="mt-6 p-4 bg-green-50 border border-green-200 rounded-lg">
                  <p className="text-sm text-green-800">
                    <span className="font-semibold">{t('✓ Order Protected')}</span> —{' '}
                    {t(
                      'Cash on delivery only — you pay the courier when your order arrives. Unworn tagged items can be returned free within 7 days of delivery.',
                    )}{' '}
                    <Link to="/returns" className="underline hover:text-green-900">
                      {t('Returns policy')}
                    </Link>
                  </p>
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-5">
                <h2 className="nv-heading text-3xl mb-4">{t('Review Your Order')}</h2>
                <div className="rounded-2xl border border-navy/10 bg-mist/20 p-4 text-sm text-navy/70">
                  {t(
                    'Please review all details before placing your order. You can go back to make any changes.',
                  )}
                </div>

                <div className="space-y-4">
                  <div className="p-4 border border-navy/10 rounded-lg">
                    <h3 className="text-sm font-medium text-navy/60 mb-2">
                      {t('Contact Information')}
                    </h3>
                    <p className="text-sm text-navy">
                      {form.firstName} {form.lastName}
                    </p>
                    <p className="text-sm text-navy/60">{form.email}</p>
                    <p className="text-sm text-navy/60">{form.phone}</p>
                  </div>

                  <div className="p-4 border border-navy/10 rounded-lg">
                    <h3 className="text-sm font-medium text-navy/60 mb-2">
                      {t('Shipping Address')}
                    </h3>
                    <p className="text-sm text-navy">{form.address}</p>
                    <p className="text-sm text-navy/60">
                      {form.city}, {form.governorate}
                    </p>
                    {form.postal && (
                      <p className="text-sm text-navy/60">
                        {t('Postal Code')}: {form.postal}
                      </p>
                    )}
                  </div>

                  <div className="p-4 border border-navy/10 rounded-lg">
                    <h3 className="text-sm font-medium text-navy/60 mb-3">
                      {t('Delivery & Payment')}
                    </h3>
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2">
                        <Package size={16} className="text-navy" />
                        <span className="text-navy">
                          {t(
                            form.delivery === 'standard' ? 'Standard Delivery' : 'Express Delivery',
                          )}
                        </span>
                        <span className="ms-auto text-navy/60">
                          {formatEGP(estimateShippingCost(subtotal, form.delivery))}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <DollarSign size={16} className="text-navy" />
                        <span className="text-navy">{t('Cash on Delivery')}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {step === 5 && orderNumber && (
              <div className="text-center py-10" data-testid="order-success">
                <div className="w-16 h-16 rounded-full bg-navy text-white flex items-center justify-center mx-auto mb-6">
                  <Check size={28} />
                </div>
                <h2 className="nv-heading text-4xl mb-3">{t('Order Confirmed')}</h2>
                <p className="text-navy/60 mb-1">
                  {t('Thank you — your NERVE order is being prepared.')}
                </p>
                <p data-testid="order-number" className="nv-eyebrow mt-4">
                  {t('Order')} #{orderNumber}
                </p>
                {confirmedOrder && (
                  <div className="mt-6 mx-auto max-w-sm border border-navy/10 rounded-lg p-4 text-sm space-y-2 text-start">
                    <div className="flex justify-between">
                      <span className="text-navy/60">{t('Subtotal')}</span>
                      <span>{formatEGP(confirmedOrder.subtotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-navy/60">{t('Shipping')}</span>
                      <span>
                        {confirmedOrder.shipping === 0
                          ? t('Free')
                          : formatEGP(confirmedOrder.shipping)}
                      </span>
                    </div>
                    {confirmedOrder.discount > 0 && (
                      <div className="flex justify-between text-navy">
                        <span className="text-navy/60">{t('Discount')}</span>
                        <span>- {formatEGP(confirmedOrder.discount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between font-semibold border-t border-navy/10 pt-2">
                      <span>{t('Total Paid (COD)')}</span>
                      <span>{formatEGP(confirmedOrder.total)}</span>
                    </div>
                  </div>
                )}
                <PolicyNotes className="mt-6 mx-auto max-w-sm text-start" withPolicyLink />
                <Link
                  to="/shop"
                  className="inline-block mt-8 bg-navy text-white nv-eyebrow px-8 py-4 hover:bg-navy-2 transition-colors"
                >
                  {t('Continue Shopping')}
                </Link>
              </div>
            )}

            {step !== 5 && (
              <div className="space-y-3 mt-8">
                {placeError && (
                  <div className="text-xs text-red-600" role="alert">
                    <p>{placeError}</p>
                    {placeDetails && (
                      <ul className="mt-1 space-y-0.5 list-disc ps-4">
                        {placeDetails.map(d => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-4">
                  {step > 1 && (
                    <button
                      type="button"
                      onClick={back}
                      className="text-sm text-navy/60 hover:text-navy"
                    >
                      {t('Back')}
                    </button>
                  )}
                  <button
                    type="submit"
                    data-testid="place-order-button"
                    disabled={placing}
                    className="flex-1 bg-navy text-white nv-eyebrow py-4 hover:bg-navy-2 transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    {placing ? (
                      <>
                        <Loader2 size={16} className="animate-spin" /> {t('Placing order…')}
                      </>
                    ) : step === 4 ? (
                      t('Place Order')
                    ) : (
                      t('Continue to Next Step')
                    )}
                  </button>
                </div>
              </div>
            )}
          </form>

          {step !== 5 && (
            <div className="bg-white border border-navy/10 rounded-2xl h-fit sticky top-24 md:top-28 overflow-hidden shadow-sm max-h-[90vh] overflow-y-auto">
              {/* Header */}
              <div className="bg-gradient-to-r from-navy to-navy-2 px-4 md:px-6 py-3 md:py-4">
                <h3 className="text-white nv-eyebrow flex items-center gap-2 text-sm md:text-base">
                  <Package size={16} />
                  {t('Order Summary')}
                </h3>
              </div>

              {/* Items */}
              <div className="p-3 md:p-6 space-y-3 md:space-y-4">
                <ul className="space-y-2 md:space-y-3 max-h-48 md:max-h-64 overflow-y-auto nv-scroll">
                  {lines.map(l => (
                    <li
                      key={`${l.productId}-${l.color}-${l.size}`}
                      className="flex gap-2 md:gap-3 pb-2 md:pb-3 border-b border-navy/5 last:border-0"
                    >
                      <div className="w-12 md:w-14 h-14 md:h-16 bg-mist flex-shrink-0 overflow-hidden rounded-lg relative">
                        <img
                          decoding="async"
                          loading="lazy"
                          src={safeImageSrc(l.image)}
                          alt={l.name}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute -top-2 -end-2 bg-navy text-white text-[10px] font-semibold w-4 h-4 rounded-full flex items-center justify-center">
                          {l.quantity}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] md:text-xs font-semibold uppercase text-navy truncate">
                          {l.name}
                        </p>
                        <p className="text-[10px] md:text-xs text-navy/60 mt-0.5">
                          {l.color} / {l.size}
                        </p>
                        <p className="text-[10px] md:text-xs text-navy/60 mt-1">
                          {formatEGP(l.price)} × {l.quantity}
                        </p>
                      </div>
                      <span className="text-xs md:text-sm font-semibold text-navy whitespace-nowrap">
                        {formatEGP(l.price * l.quantity)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Divider */}
              <div className="mx-3 md:mx-6 border-t border-navy/10" />

              {/* Pricing */}
              <div className="px-3 md:px-6 py-3 md:py-4 space-y-2 md:space-y-3 text-xs md:text-sm">
                <div className="flex justify-between items-center text-navy/60">
                  <span>{t('Subtotal')}</span>
                  <span className="font-medium text-navy">{formatEGP(subtotal)}</span>
                </div>

                {appliedDiscount && (
                  <div className="flex justify-between items-center text-green-600">
                    <span>
                      {t('Discount')} ({appliedDiscount.code})
                    </span>
                    <span className="font-medium">- {formatEGP(discountAmount)}</span>
                  </div>
                )}

                <div className="flex justify-between items-center text-navy/60">
                  <span>{t('Shipping')}</span>
                  <span className="font-medium text-navy">
                    {shippingCost === 0 ? (
                      <span className="text-green-600">{t('Free')}</span>
                    ) : (
                      formatEGP(shippingCost)
                    )}
                  </span>
                </div>

                <div className="flex justify-between items-center text-navy/60 text-[11px]">
                  <span>{t('VAT (14% incl.)')}</span>
                  <span>{formatEGP(vatAmount)}</span>
                </div>

                {/* Total */}
                <div className="pt-2 md:pt-3 border-t border-navy/10 flex justify-between items-center">
                  <span className="font-semibold text-navy">{t('Total')}</span>
                  <span className="text-base md:text-lg font-bold text-navy">
                    {formatEGP(finalTotal)}
                  </span>
                </div>
              </div>

              <PolicyNotes className="mx-3 md:mx-6 mb-3 md:mb-6" withPolicyLink />

              {/* Discount Code Section */}
              <div className="mx-3 md:mx-6 mb-3 md:mb-6">
                <div className="rounded-lg border border-navy/10 bg-mist/30 p-3 md:p-4">
                  <p className="text-[10px] md:text-[11px] font-semibold text-navy/70 mb-2 md:mb-3 uppercase tracking-wide">
                    {t('Discount Code')}
                  </p>
                  {appliedDiscount ? (
                    <div className="flex items-center gap-2">
                      <span className="flex-1 text-xs md:text-sm font-medium bg-green-50 text-green-700 px-3 py-2 rounded border border-green-200">
                        {appliedDiscount.code}
                      </span>
                      <button
                        onClick={handleRemoveDiscount}
                        className="px-2 md:px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded transition-colors"
                      >
                        {t('Remove')}
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleApplyDiscount} className="flex gap-2">
                      <input
                        type="text"
                        value={form.discountCode}
                        onChange={e => setForm(f => ({ ...f, discountCode: e.target.value }))}
                        placeholder={t('Enter code')}
                        className="flex-1 border border-navy/20 px-3 py-2 text-xs rounded focus:outline-none focus:border-navy focus:ring-1 focus:ring-navy/20 transition-colors"
                        disabled={applyingDiscount}
                      />
                      <button
                        type="submit"
                        disabled={applyingDiscount}
                        className="bg-navy text-white px-3 md:px-4 py-2 text-xs font-medium rounded hover:bg-navy-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 whitespace-nowrap"
                      >
                        {applyingDiscount ? (
                          <>
                            <Loader2 size={14} className="animate-spin" />
                            {t('Applying...')}
                          </>
                        ) : (
                          t('Apply')
                        )}
                      </button>
                    </form>
                  )}
                </div>
              </div>

              {/* Footer */}
              <div className="bg-mist/30 border-t border-navy/10 px-3 md:px-6 py-2 md:py-3 text-[10px] md:text-[11px] text-navy/60 flex items-start gap-2">
                <Truck size={14} className="flex-shrink-0 mt-0.5 text-navy/60" />
                <span>
                  <span className="font-semibold text-navy/80">
                    {t('Standard 4–7 days · Express 1–2 business days')}
                  </span>{' '}
                  {t('· cash on delivery across Egypt.')}{' '}
                  <Link to="/shipping" className="underline hover:text-navy">
                    {t('Shipping')}
                  </Link>
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function inputCls(hasError: boolean) {
  return `w-full border ${
    hasError ? 'border-red-500' : 'border-navy/20'
  } px-4 py-3 text-sm focus:outline-none focus:border-navy transition-colors`;
}

function Field({
  label,
  error,
  required,
  errorId,
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  errorId?: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <label className="block">
      <span className="text-xs font-medium text-navy/60 mb-1.5 block">
        {t(label)}
        {required && (
          <span className="text-red-500 ms-0.5" aria-hidden="true">
            *
          </span>
        )}
      </span>
      {children}
      {error && (
        <span id={errorId} className="text-xs text-red-600 mt-1 block" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}
