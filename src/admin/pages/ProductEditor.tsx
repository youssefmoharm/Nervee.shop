import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  ImagePlus,
  Loader2,
  PackagePlus,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../context/ToastContext';
import { useAccess } from '../lib/access';
import {
  CATEGORIES,
  SIZE_LABEL_RE,
  STANDARD_SIZES,
  catalog,
  compareSizes,
  normalizeSizeLabel,
  sortedSizes,
  type ProductStatus,
} from '../lib/api';
import { useAction, useAdminQuery } from '../lib/hooks';
import { dateTime, money, pct } from '../lib/format';
import { toAdminError, unwrap } from '../lib/rpc';
import { IMAGE_ACCEPT, uploadImage, validateImage } from '../lib/uploads';
import {
  BADGES,
  LIMITS,
  buildPayload,
  discountPercent,
  draftSignature,
  emptyDraft,
  fieldLabel,
  newUid,
  slugify,
  toDraft,
  validateDraft,
  wholeNumber,
  type ColorDraft,
  type ColorRecord,
  type DraftErrors,
  type GalleryDraft,
  type InventoryRecord,
  type ProductDraft,
  type ProductRecord,
  type Size,
} from '../lib/productForm';
import { AdjustStockDialog } from '../components/StockDialogs';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  Notice,
  PageHeader,
  Select,
  Skeleton,
  StatusBadge,
  Textarea,
  Toggle,
  buttonClass,
  cx,
} from '../components/ui';

const PRODUCT_COLUMNS =
  'id, slug, name, category, subcategory, collection_id, price, compare_at_price, badge, is_best_seller, is_featured, status, description, short_description, material, care, fit_notes, sku, tags, seo_title, seo_description, weight_grams, gallery, image_alts, created_at, updated_at, published_at, archived_at';

interface EditorData {
  product: ProductRecord | null;
  colors: ColorRecord[];
  inventory: InventoryRecord[];
  unitCost: number | null;
  /** null when collections could not be read (the field is then disabled). */
  collections: { id: string; name: string }[] | null;
}

async function loadEditor(id: string | undefined, canSeeCost: boolean): Promise<EditorData> {
  const collectionsQuery = supabase.from('collections').select('id, name').order('name');
  if (!id) {
    const c = await collectionsQuery;
    return {
      product: null,
      colors: [],
      inventory: [],
      unitCost: null,
      collections: c.error ? null : c.data ?? [],
    };
  }
  const [product, colors, inventory, cost, collections] = await Promise.all([
    supabase.from('products').select(PRODUCT_COLUMNS).eq('id', id).maybeSingle(),
    supabase
      .from('product_colors')
      .select('name, hex, image, hover_image, sort_order')
      .eq('product_id', id)
      .order('sort_order'),
    supabase
      .from('product_inventory')
      .select('size, stock_quantity, low_stock_threshold')
      .eq('product_id', id),
    canSeeCost
      ? supabase.from('product_costs').select('unit_cost').eq('product_id', id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    collectionsQuery,
  ]);
  return {
    product: unwrap(product) as ProductRecord | null,
    colors: (unwrap(colors) ?? []) as ColorRecord[],
    inventory: (unwrap(inventory) ?? []) as InventoryRecord[],
    unitCost: (unwrap(cost) as { unit_cost: number } | null)?.unit_cost ?? null,
    collections: collections.error ? null : collections.data ?? [],
  };
}

const STATUS_HELP: Record<ProductStatus, string> = {
  draft: 'Hidden from the store. Only admins can see it.',
  active: 'Visible in the store and available to buy.',
  archived: 'Hidden from the store. Kept for order history and reports.',
};

export default function ProductEditor() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id;
  const navigate = useNavigate();
  const { can } = useAccess();
  const canWrite = can('products.write');
  const canSeeCost = can('finance.view');
  const canWriteCost = can('finance.write');
  const canStock = can('inventory.write');
  const { showToast } = useToast();
  const { run, pending } = useAction();

  const query = useAdminQuery(() => loadEditor(id, canSeeCost), [id, canSeeCost]);
  const [draft, setDraft] = useState<ProductDraft>(emptyDraft);
  // What the database holds; the form is dirty when it differs.
  const [baseline, setBaseline] = useState<ProductDraft>(emptyDraft);
  const [savedCost, setSavedCost] = useState<string>('');
  const [errors, setErrors] = useState<DraftErrors>({});
  const [showSummary, setShowSummary] = useState(false);
  const [adjusting, setAdjusting] = useState<Size | null>(null);
  const [confirm, setConfirm] = useState<'archive' | 'restore' | 'delete' | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // (Re)initialise the form whenever fresh data arrives.
  useEffect(() => {
    const data = query.data;
    if (!data) return;
    const next = data.product
      ? toDraft(data.product, data.colors, data.inventory, data.unitCost)
      : emptyDraft();
    setDraft(next);
    setBaseline(next);
    setSavedCost(next.unit_cost);
    setErrors({});
    setShowSummary(false);
  }, [query.data]);

  const dirty = useMemo(
    () => draftSignature(draft) !== draftSignature(baseline),
    [draft, baseline],
  );
  const savedSizes = useMemo(() => (query.data?.inventory ?? []).map(i => i.size), [query.data]);

  // Leaving the page with unsaved edits asks first (tab close / reload).
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const update = (patch: Partial<ProductDraft>) => setDraft(d => ({ ...d, ...patch }));
  const product = query.data?.product ?? null;
  const savedStatus = product?.status ?? 'draft';

  const save = async (status: ProductStatus = draft.status) => {
    const includeCost = canWriteCost && draft.unit_cost.trim() !== savedCost.trim();
    const found = validateDraft(draft, { status, includeCost, isNew, canAddStock: canStock });
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setShowSummary(true);
      const first = Object.keys(found)[0];
      window.requestAnimationFrame(() => {
        const el = formRef.current?.querySelector<HTMLElement>(`[data-field="${first}"]`);
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el?.querySelector<HTMLElement>('input, textarea, select, button')?.focus({
          preventScroll: true,
        });
      });
      return;
    }
    setShowSummary(false);
    const payload = buildPayload(draft, { id: product?.id, status, includeCost });
    const result = await run(() => catalog.save(payload), { error: 'Product not saved' });
    if (!result) return;
    const verb = status === 'active' && savedStatus !== 'active' ? 'published' : 'saved';
    showToast(`${payload.name} ${verb}${status === 'draft' ? ' as a draft' : ''}`, 'success');
    setBaseline({ ...draft, status });
    if (isNew) navigate('/admin/products');
    else query.reload();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void save();
  };

  const publish = () => {
    if (formRef.current && !formRef.current.reportValidity()) return;
    void save('active');
  };

  const changeStatus = async (status: ProductStatus) => {
    if (!product) return;
    const done = await run(() => catalog.bulk([product.id], 'set_status', { status }), {
      success: status === 'archived' ? 'Product archived' : 'Product restored as a draft',
      error: 'Status not changed',
    });
    setConfirm(null);
    if (done !== undefined) query.reload();
  };

  const remove = async () => {
    if (!product) return;
    const result = await run(() => catalog.remove([product.id]), { error: 'Product not deleted' });
    setConfirm(null);
    if (!result) return;
    if (result.deleted > 0) {
      showToast(`${product.name} deleted`, 'success');
      navigate('/admin/products');
    } else {
      showToast(`${product.name} has orders, so it was archived instead of deleted`, 'info', 6000);
      query.reload();
    }
  };

  if (query.loading && !query.data) return <EditorSkeleton />;
  if (query.error && !query.data) return <ErrorState error={query.error} onRetry={query.reload} />;
  if (!isNew && query.data && !product) {
    return (
      <EmptyState
        title="Product not found"
        description="It may have been deleted. Check the product list."
        action={
          <Link to="/admin/products" className={buttonClass('secondary')}>
            Back to products
          </Link>
        }
        testId="product-not-found"
      />
    );
  }

  const collections = query.data?.collections ?? null;
  const price = wholeNumber(draft.price);
  const compare = wholeNumber(draft.compare_at);
  const discount = discountPercent(
    Number.isNaN(price) ? null : price,
    Number.isNaN(compare) ? null : compare,
  );
  const cost = wholeNumber(draft.unit_cost);
  const margin =
    price && !Number.isNaN(price) && cost !== null && !Number.isNaN(cost)
      ? (price - cost) / price
      : null;
  const folder = `products/${draft.slug || 'new'}`;
  const errorKeys = Object.keys(errors);
  const summaryLabels = [...new Set(errorKeys.map(fieldLabel))];

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      aria-label={isNew ? 'New product' : `Edit ${product?.name ?? 'product'}`}
    >
      <PageHeader
        testId="product-editor"
        eyebrow={
          <Link
            to="/admin/products"
            className="inline-flex items-center gap-1 hover:text-admin-text"
          >
            <ArrowLeft size={13} aria-hidden /> Products
          </Link>
        }
        title={isNew ? 'New product' : `Edit product: ${product?.name ?? ''}`}
        description={
          isNew ? (
            'New products start as drafts. Publish when the listing is complete.'
          ) : (
            <span className="inline-flex flex-wrap items-center gap-2">
              <StatusBadge status={savedStatus} />
              <span className="font-mono text-xs">{product?.id}</span>
              {product?.updated_at && <span>Updated {dateTime(product.updated_at)}</span>}
            </span>
          )
        }
        actions={
          <>
            {!isNew && product && (
              <>
                <Link
                  to={`/admin/products/${product.id}/analytics`}
                  className={buttonClass('ghost')}
                >
                  <BarChart3 size={15} aria-hidden /> Analytics
                </Link>
                {savedStatus === 'active' && (
                  <a
                    href={`/product/${product.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className={buttonClass('ghost')}
                  >
                    <ExternalLink size={15} aria-hidden /> View in store
                  </a>
                )}
              </>
            )}
            {canWrite && draft.status !== 'active' && (
              <Button onClick={publish} disabled={pending} data-testid="product-publish-button">
                Publish
              </Button>
            )}
            {canWrite && (
              <Button
                type="submit"
                variant="primary"
                loading={pending}
                data-testid="product-save-button"
              >
                {draft.status === 'draft' ? 'Save draft' : 'Save product'}
              </Button>
            )}
          </>
        }
      />

      {!canWrite && (
        <div className="mb-4">
          <Notice tone="info" title="View only">
            Your role can view products but not change them.
            {canStock && ' Stock levels can be changed on the Inventory page.'}
          </Notice>
        </div>
      )}
      {showSummary && errorKeys.length > 0 && (
        <div className="mb-4" data-testid="product-form-errors">
          <Notice tone="bad" title="Nothing was saved">
            Check {summaryLabels.length === 1 ? 'this field' : 'these fields'}:{' '}
            {summaryLabels.join(', ')}.
          </Notice>
        </div>
      )}

      <fieldset disabled={!canWrite} className="m-0 min-w-0 border-0 p-0">
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-4 lg:col-span-2">
            <Card title="Basics">
              <div className="space-y-4">
                <Field label="Name" htmlFor="product-name" error={errors.name} required>
                  <div data-field="name">
                    <Input
                      id="product-name"
                      data-testid="product-name-input"
                      value={draft.name}
                      required
                      maxLength={LIMITS.name}
                      aria-invalid={!!errors.name}
                      onChange={e => {
                        const name = e.target.value;
                        update(draft.slugEdited ? { name } : { name, slug: slugify(name) });
                      }}
                    />
                  </div>
                </Field>
                <Field
                  label="URL handle"
                  htmlFor="product-slug"
                  error={errors.slug}
                  hint={
                    !isNew && product && draft.slug !== product.slug
                      ? 'Changing the handle breaks links that already point to this product.'
                      : `Store link: /product/${draft.slug || '…'}`
                  }
                >
                  <div data-field="slug">
                    <Input
                      id="product-slug"
                      value={draft.slug}
                      maxLength={LIMITS.slug}
                      aria-invalid={!!errors.slug}
                      onChange={e =>
                        update({
                          slug: e.target.value.toLowerCase().replace(/\s+/g, '-'),
                          slugEdited: true,
                        })
                      }
                      className="font-mono"
                    />
                  </div>
                </Field>
                <Field
                  label="Short description"
                  htmlFor="product-short"
                  error={errors.short_description}
                  hint={
                    <Counter
                      value={draft.short_description}
                      max={LIMITS.shortDescription}
                      text="Shown in listings and previews."
                    />
                  }
                >
                  <div data-field="short_description">
                    <Textarea
                      id="product-short"
                      rows={2}
                      value={draft.short_description}
                      maxLength={LIMITS.shortDescription}
                      onChange={e => update({ short_description: e.target.value })}
                    />
                  </div>
                </Field>
                <Field
                  label="Description"
                  htmlFor="product-description"
                  error={errors.description}
                  hint="Required before publishing (10+ characters)."
                >
                  <div data-field="description">
                    <Textarea
                      id="product-description"
                      data-testid="product-description-input"
                      rows={6}
                      value={draft.description}
                      maxLength={LIMITS.description}
                      aria-invalid={!!errors.description}
                      onChange={e => update({ description: e.target.value })}
                    />
                  </div>
                </Field>
              </div>
            </Card>

            <Card
              title="Colors"
              description="Each color has its own photo (shown first on the product page) and an optional hover photo."
              actions={
                <Button
                  size="sm"
                  icon={<Plus size={14} aria-hidden />}
                  disabled={draft.colors.length >= LIMITS.colors}
                  onClick={() =>
                    update({
                      colors: [
                        ...draft.colors,
                        { uid: newUid(), name: '', hex: '#1f2a44', image: '', hover_image: '' },
                      ],
                    })
                  }
                  data-testid="add-color-button"
                >
                  Add color
                </Button>
              }
            >
              <div data-field="colors">
                {errors.colors && (
                  <p className="mb-3 text-xs text-admin-bad" role="alert">
                    {errors.colors}
                  </p>
                )}
                {draft.colors.length === 0 ? (
                  <p className="text-sm text-admin-muted">
                    No colors yet. Add at least one color with a photo before publishing.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {draft.colors.map((c, i) => (
                      <ColorRow
                        key={c.uid}
                        color={c}
                        index={i}
                        count={draft.colors.length}
                        error={errors[`color:${c.uid}`]}
                        folder={folder}
                        onChange={patch =>
                          setDraft(d => ({
                            ...d,
                            colors: d.colors.map(x => (x.uid === c.uid ? { ...x, ...patch } : x)),
                          }))
                        }
                        onMove={dir =>
                          setDraft(d => ({ ...d, colors: move(d.colors, i, i + dir) }))
                        }
                        onRemove={() =>
                          setDraft(d => ({ ...d, colors: d.colors.filter(x => x.uid !== c.uid) }))
                        }
                      />
                    ))}
                  </ul>
                )}
              </div>
            </Card>

            <Card
              title="Additional images"
              description="Shown after the selected color's photo, in this order. Drag to reorder."
            >
              <div data-field="gallery">
                <GalleryEditor
                  items={draft.gallery}
                  setItems={fn => setDraft(d => ({ ...d, gallery: fn(d.gallery) }))}
                  folder={folder}
                  error={errors.gallery}
                />
              </div>
            </Card>

            <Card
              title="Sizes & stock"
              description="Stock is counted per size and shared by every color of this product."
            >
              <SizesEditor
                draft={draft}
                errors={errors}
                isNew={isNew}
                canStock={canStock}
                savedSizes={savedSizes}
                onToggle={size => {
                  const same = (s: string) => s.toUpperCase() === size.toUpperCase();
                  const existing = draft.sizes.find(s => same(s.size));
                  if (existing) {
                    if (existing.existing && existing.stock > 0) {
                      showToast(
                        `Size ${existing.size} still has ${existing.stock} in stock. Set it to 0 before removing the size.`,
                        'error',
                        6000,
                      );
                      return;
                    }
                    update({ sizes: draft.sizes.filter(s => s !== existing) });
                  } else {
                    // A size removed in this edit comes back with its saved stock.
                    const saved = query.data?.inventory.find(i => same(i.size));
                    const next = saved
                      ? {
                          size: saved.size,
                          existing: true,
                          stock: saved.stock_quantity ?? 0,
                          initial: '',
                          threshold: String(saved.low_stock_threshold ?? 5),
                        }
                      : { size, existing: false, stock: 0, initial: '', threshold: '5' };
                    update({
                      sizes: [...draft.sizes, next].sort((a, b) => compareSizes(a.size, b.size)),
                    });
                  }
                }}
                onChange={(size, patch) =>
                  setDraft(d => ({
                    ...d,
                    sizes: d.sizes.map(s => (s.size === size ? { ...s, ...patch } : s)),
                  }))
                }
                onAdjust={size => setAdjusting(size)}
              />
            </Card>

            <Card title="Details">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Material" htmlFor="product-material" className="sm:col-span-2">
                  <Input
                    id="product-material"
                    data-testid="product-material-input"
                    value={draft.material}
                    maxLength={LIMITS.material}
                    onChange={e => update({ material: e.target.value })}
                    placeholder="e.g. 100% cotton, 240 GSM"
                  />
                </Field>
                <Field
                  label="Care instructions"
                  htmlFor="product-care"
                  error={errors.care}
                  hint="One instruction per line."
                  className="sm:col-span-2"
                >
                  <div data-field="care">
                    <Textarea
                      id="product-care"
                      rows={3}
                      value={draft.care}
                      onChange={e => update({ care: e.target.value })}
                    />
                  </div>
                </Field>
                <Field label="Fit notes" htmlFor="product-fit">
                  <Input
                    id="product-fit"
                    value={draft.fit_notes}
                    maxLength={LIMITS.fitNotes}
                    onChange={e => update({ fit_notes: e.target.value })}
                    placeholder="e.g. Oversized, size down for a regular fit"
                  />
                </Field>
                <Field
                  label="Weight (grams)"
                  htmlFor="product-weight"
                  error={errors.weight}
                  hint="Used for shipping."
                >
                  <div data-field="weight">
                    <Input
                      id="product-weight"
                      type="number"
                      min={0}
                      max={LIMITS.weight}
                      step={1}
                      inputMode="numeric"
                      value={draft.weight}
                      onChange={e => update({ weight: e.target.value })}
                    />
                  </div>
                </Field>
              </div>
            </Card>

            <Card
              title="Search engine listing"
              description="Leave empty to use the product name and short description."
            >
              <div className="space-y-4">
                <Field
                  label="SEO title"
                  htmlFor="product-seo-title"
                  error={errors.seo_title}
                  hint={<Counter value={draft.seo_title} max={LIMITS.seoTitle} />}
                >
                  <div data-field="seo_title">
                    <Input
                      id="product-seo-title"
                      value={draft.seo_title}
                      maxLength={LIMITS.seoTitle}
                      onChange={e => update({ seo_title: e.target.value })}
                    />
                  </div>
                </Field>
                <Field
                  label="SEO description"
                  htmlFor="product-seo-description"
                  error={errors.seo_description}
                  hint={<Counter value={draft.seo_description} max={LIMITS.seoDescription} />}
                >
                  <div data-field="seo_description">
                    <Textarea
                      id="product-seo-description"
                      rows={2}
                      value={draft.seo_description}
                      maxLength={LIMITS.seoDescription}
                      onChange={e => update({ seo_description: e.target.value })}
                    />
                  </div>
                </Field>
                <SeoPreview draft={draft} />
              </div>
            </Card>
          </div>

          <div className="min-w-0 space-y-4">
            <Card title="Status">
              <Field label="Visibility" htmlFor="product-status" hint={STATUS_HELP[draft.status]}>
                <Select
                  id="product-status"
                  value={draft.status}
                  onChange={e => update({ status: e.target.value as ProductStatus })}
                  data-testid="product-status-select"
                >
                  <option value="draft">Draft</option>
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                </Select>
              </Field>
              {!isNew && product && (
                <dl className="mt-4 space-y-1.5 text-xs">
                  <Meta label="Created" value={dateTime(product.created_at)} />
                  {product.published_at && (
                    <Meta label="First published" value={dateTime(product.published_at)} />
                  )}
                  {product.archived_at && (
                    <Meta label="Archived" value={dateTime(product.archived_at)} />
                  )}
                </dl>
              )}
            </Card>

            <Card title="Pricing">
              <div className="space-y-4">
                <Field label="Price (EGP)" htmlFor="product-price" error={errors.price} required>
                  <div data-field="price">
                    <Input
                      id="product-price"
                      data-testid="product-price-input"
                      type="number"
                      min={1}
                      max={LIMITS.price}
                      step={1}
                      inputMode="numeric"
                      required
                      aria-invalid={!!errors.price}
                      value={draft.price}
                      onChange={e => update({ price: e.target.value })}
                    />
                  </div>
                </Field>
                <Field
                  label="Compare-at price (EGP)"
                  htmlFor="product-compare"
                  error={errors.compare_at}
                  hint={
                    discount !== null
                      ? `Shown as ${discount}% off.`
                      : 'Original price, shown struck through. Leave empty when not on sale.'
                  }
                >
                  <div data-field="compare_at">
                    <Input
                      id="product-compare"
                      data-testid="product-compare-at-input"
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      aria-invalid={!!errors.compare_at}
                      value={draft.compare_at}
                      onChange={e => update({ compare_at: e.target.value })}
                    />
                  </div>
                </Field>
                {canSeeCost && (
                  <Field
                    label="Cost per item (EGP)"
                    htmlFor="product-cost"
                    error={errors.unit_cost}
                    hint={
                      !canWriteCost
                        ? 'Your role can see costs but not change them.'
                        : 'Private. Used for gross profit; leave empty if unknown (profit then excludes this product).'
                    }
                  >
                    <div data-field="unit_cost">
                      <Input
                        id="product-cost"
                        type="number"
                        min={0}
                        max={LIMITS.price}
                        step={1}
                        inputMode="numeric"
                        disabled={!canWriteCost}
                        value={draft.unit_cost}
                        onChange={e => update({ unit_cost: e.target.value })}
                      />
                    </div>
                  </Field>
                )}
                {canSeeCost && margin !== null && (
                  <dl className="space-y-1.5 rounded-lg bg-admin-subtle p-3 text-xs">
                    <Meta
                      label="Profit per item at this price"
                      value={money((price ?? 0) - (cost ?? 0))}
                    />
                    <Meta
                      label="Margin"
                      value={pct(margin)}
                      tone={margin < 0 ? 'bad' : undefined}
                    />
                  </dl>
                )}
              </div>
            </Card>

            <Card title="Organization">
              <div className="space-y-4">
                <Field label="Category" htmlFor="product-category" required>
                  <Select
                    id="product-category"
                    value={draft.category}
                    onChange={e => update({ category: e.target.value })}
                  >
                    {CATEGORIES.map(c => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Subcategory" htmlFor="product-subcategory" error={errors.subcategory}>
                  <div data-field="subcategory">
                    <Input
                      id="product-subcategory"
                      value={draft.subcategory}
                      maxLength={LIMITS.subcategory}
                      onChange={e => update({ subcategory: e.target.value })}
                      placeholder="e.g. Oversized tees"
                    />
                  </div>
                </Field>
                <Field
                  label="Collection"
                  htmlFor="product-collection"
                  hint={collections === null ? 'Collections could not be loaded.' : undefined}
                >
                  <Select
                    id="product-collection"
                    value={draft.collection_id}
                    disabled={collections === null}
                    onChange={e => update({ collection_id: e.target.value })}
                  >
                    <option value="">No collection</option>
                    {(collections ?? []).map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    {draft.collection_id &&
                      collections &&
                      !collections.some(c => c.id === draft.collection_id) && (
                        <option value={draft.collection_id}>{draft.collection_id}</option>
                      )}
                  </Select>
                </Field>
                <Field
                  label="SKU"
                  htmlFor="product-sku"
                  error={errors.sku}
                  hint="Stored in capitals. Must be unique."
                >
                  <div data-field="sku">
                    <Input
                      id="product-sku"
                      value={draft.sku}
                      maxLength={64}
                      onChange={e => update({ sku: e.target.value.toUpperCase() })}
                      className="font-mono"
                    />
                  </div>
                </Field>
                <div data-field="tags">
                  <TagInput
                    tags={draft.tags}
                    onChange={tags => update({ tags })}
                    error={errors.tags}
                  />
                </div>
                <Field
                  label="Badge"
                  htmlFor="product-badge"
                  hint="Small label on the product card."
                >
                  <Select
                    id="product-badge"
                    value={draft.badge}
                    onChange={e => update({ badge: e.target.value })}
                  >
                    <option value="">None</option>
                    {BADGES.map(b => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Toggle
                  checked={draft.is_featured}
                  onChange={v => update({ is_featured: v })}
                  label="Featured"
                  description="Promoted on the home page."
                />
                <Toggle
                  checked={draft.is_best_seller}
                  onChange={v => update({ is_best_seller: v })}
                  label="Best seller"
                  description="Listed in the best sellers section."
                />
              </div>
            </Card>

            {!isNew && product && canWrite && (
              <Card title="Archive or delete">
                <div className="space-y-3 text-sm text-admin-muted">
                  {dirty && <p className="text-xs">Save or discard your changes first.</p>}
                  {savedStatus === 'archived' ? (
                    <Button
                      icon={<RotateCcw size={14} aria-hidden />}
                      disabled={dirty || pending}
                      onClick={() => setConfirm('restore')}
                      className="w-full"
                    >
                      Restore as draft
                    </Button>
                  ) : (
                    <Button
                      icon={<Archive size={14} aria-hidden />}
                      disabled={dirty || pending}
                      onClick={() => setConfirm('archive')}
                      className="w-full"
                      data-testid="product-archive-button"
                    >
                      Archive product
                    </Button>
                  )}
                  <Button
                    variant="danger"
                    icon={<Trash2 size={14} aria-hidden />}
                    disabled={dirty || pending}
                    onClick={() => setConfirm('delete')}
                    className="w-full"
                    data-testid="product-delete-button"
                  >
                    Delete product
                  </Button>
                  <p className="text-xs">
                    Products with orders are archived instead of deleted, so order history stays
                    intact.
                  </p>
                </div>
              </Card>
            )}
          </div>
        </div>
      </fieldset>

      {canWrite && dirty && (
        <div className="sticky bottom-0 z-20 -mx-3 mt-6 border-t border-admin-border bg-admin-surface/95 px-3 py-3 backdrop-blur sm:-mx-5 sm:px-5 lg:-mx-8 lg:px-8">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-sm text-admin-muted">Unsaved changes</span>
            <Button
              variant="ghost"
              onClick={() => {
                const data = query.data;
                const reset = data?.product
                  ? toDraft(data.product, data.colors, data.inventory, data.unitCost)
                  : emptyDraft();
                setDraft(reset);
                setBaseline(reset);
                setErrors({});
                setShowSummary(false);
              }}
            >
              Discard
            </Button>
            <Button type="submit" variant="primary" loading={pending}>
              {draft.status === 'draft' ? 'Save draft' : 'Save product'}
            </Button>
          </div>
        </div>
      )}

      {adjusting && product && (
        <AdjustStockDialog
          productId={product.id}
          productName={product.name}
          size={adjusting}
          current={draft.sizes.find(s => s.size === adjusting)?.stock ?? 0}
          onClose={() => setAdjusting(null)}
          onDone={qty => {
            // Stock is saved by the ledger RPC; reflect it without marking the form dirty.
            const apply = (d: ProductDraft) => ({
              ...d,
              sizes: d.sizes.map(s => (s.size === adjusting ? { ...s, stock: qty } : s)),
            });
            setDraft(apply);
            setBaseline(apply);
          }}
        />
      )}

      <ConfirmDialog
        open={confirm === 'archive'}
        onClose={() => setConfirm(null)}
        onConfirm={() => void changeStatus('archived')}
        pending={pending}
        title={`Archive ${product?.name ?? 'product'}?`}
        confirmLabel="Archive"
        body="The product disappears from the store. Orders, stock and reports keep it, and you can restore it later."
      />
      <ConfirmDialog
        open={confirm === 'restore'}
        onClose={() => setConfirm(null)}
        onConfirm={() => void changeStatus('draft')}
        pending={pending}
        tone="primary"
        title={`Restore ${product?.name ?? 'product'}?`}
        confirmLabel="Restore as draft"
        body="It comes back as a draft, hidden from the store until you publish it."
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        onConfirm={() => void remove()}
        pending={pending}
        title={`Delete ${product?.name ?? 'product'}?`}
        confirmLabel="Delete product"
        confirmText="DELETE"
        body={
          <>
            Deleting removes the listing, its colors and its stock records. If any order includes
            it, it is archived instead.{' '}
            <strong className="text-admin-text">Deletion cannot be undone.</strong>
          </>
        }
      />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function Counter({ value, max, text }: { value: string; max: number; text?: string }) {
  const n = value.trim().length;
  return (
    <span className="flex justify-between gap-2">
      <span>{text}</span>
      <span className={cx('nv-num', n > max * 0.9 && 'text-admin-warn')}>
        {n}/{max}
      </span>
    </span>
  );
}

function Meta({ label, value, tone }: { label: string; value: ReactNode; tone?: 'bad' }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-admin-muted">{label}</dt>
      <dd
        className={cx('nv-num text-right', tone === 'bad' ? 'text-admin-bad' : 'text-admin-text')}
      >
        {value}
      </dd>
    </div>
  );
}

function EditorSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading product">
      <Skeleton className="h-8 w-64" />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-48" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-32" />
          <Skeleton className="h-48" />
        </div>
      </div>
    </div>
  );
}

/** One image: preview, upload/replace and remove. */
function ImageSlot({
  label,
  url,
  folder,
  onChange,
  emphasis,
}: {
  label: string;
  url: string;
  folder: string;
  onChange: (url: string) => void;
  emphasis?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { showToast } = useToast();

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const problem = validateImage(file);
    if (problem) {
      showToast(problem, 'error', 6000);
      return;
    }
    setBusy(true);
    try {
      onChange(await uploadImage('product-images', folder, file));
    } catch (err) {
      showToast(`Upload failed: ${toAdminError(err).message}`, 'error', 6000);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="w-24 shrink-0">
      <p className="mb-1 text-[11px] font-medium text-admin-muted">{label}</p>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className={cx(
          'relative flex h-28 w-24 items-center justify-center overflow-hidden rounded-lg border bg-admin-subtle text-admin-faint hover:border-admin-accent/60',
          emphasis && !url ? 'border-dashed border-admin-warn' : 'border-admin-border',
        )}
        aria-label={url ? `Replace ${label.toLowerCase()}` : `Upload ${label.toLowerCase()}`}
      >
        {url ? (
          <img src={url} alt="" className="h-full w-full object-cover" />
        ) : (
          <ImagePlus size={20} aria-hidden />
        )}
        {busy && (
          <span className="absolute inset-0 flex items-center justify-center bg-admin-surface/70">
            <Loader2 size={18} className="animate-spin" aria-hidden />
            <span className="sr-only">Uploading</span>
          </span>
        )}
      </button>
      {url && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="mt-1 text-[11px] text-admin-muted hover:text-admin-bad"
        >
          Remove
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={e => void pick(e.target.files?.[0])}
      />
    </div>
  );
}

function ColorRow({
  color,
  index,
  count,
  error,
  folder,
  onChange,
  onMove,
  onRemove,
}: {
  color: ColorDraft;
  index: number;
  count: number;
  error?: string;
  folder: string;
  onChange: (patch: Partial<ColorDraft>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const nameId = `color-name-${color.uid}`;
  return (
    <li className="rounded-lg border border-admin-border p-3" data-field={`color:${color.uid}`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[180px] flex-1 space-y-2">
          <label htmlFor={nameId} className="block text-xs font-medium text-admin-text">
            Color name
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={/^#[0-9a-f]{6}$/i.test(color.hex) ? color.hex : '#000000'}
              onChange={e => onChange({ hex: e.target.value })}
              aria-label={`Swatch for ${color.name || 'this color'}`}
              className="h-9 w-10 shrink-0 cursor-pointer rounded border border-admin-border bg-transparent p-0.5"
            />
            <Input
              id={nameId}
              value={color.name}
              maxLength={LIMITS.colorName}
              onChange={e => onChange({ name: e.target.value })}
              placeholder="e.g. Navy"
              aria-invalid={!!error}
            />
          </div>
          <Input
            aria-label={`Hex value for ${color.name || 'this color'}`}
            value={color.hex}
            maxLength={7}
            onChange={e =>
              onChange({
                hex: e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`,
              })
            }
            className="h-8 w-28 font-mono text-xs"
          />
          {error && (
            <p className="text-xs text-admin-bad" role="alert">
              {error}
            </p>
          )}
        </div>
        <ImageSlot
          label="Photo"
          url={color.image}
          folder={`${folder}/${color.name || 'color'}`}
          onChange={image => onChange({ image })}
          emphasis
        />
        <ImageSlot
          label="Hover photo"
          url={color.hover_image}
          folder={`${folder}/${color.name || 'color'}`}
          onChange={hover_image => onChange({ hover_image })}
        />
        <div className="flex flex-col gap-1">
          <IconButton
            label={`Move ${color.name || 'color'} up`}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ChevronUp size={16} />
          </IconButton>
          <IconButton
            label={`Move ${color.name || 'color'} down`}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ChevronDown size={16} />
          </IconButton>
          <IconButton
            label={`Remove ${color.name || 'color'}`}
            onClick={onRemove}
            className="hover:text-admin-bad"
          >
            <Trash2 size={16} />
          </IconButton>
        </div>
      </div>
    </li>
  );
}

function GalleryEditor({
  items,
  setItems,
  folder,
  error,
}: {
  items: GalleryDraft[];
  setItems: (fn: (items: GalleryDraft[]) => GalleryDraft[]) => void;
  folder: string;
  error?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const { showToast } = useToast();
  const room = LIMITS.gallery - items.length;

  const add = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    if (list.length > room)
      showToast(`Only ${room} more image${room === 1 ? '' : 's'} fit (12 at most).`, 'error', 6000);
    const accepted = list.slice(0, Math.max(0, room)).filter(f => {
      const problem = validateImage(f);
      if (problem) showToast(problem, 'error', 6000);
      return !problem;
    });
    setUploading(accepted.length);
    for (const file of accepted) {
      try {
        const url = await uploadImage('product-images', `${folder}/gallery`, file);
        setItems(prev =>
          prev.length >= LIMITS.gallery ? prev : [...prev, { uid: newUid(), url, alt: '' }],
        );
      } catch (err) {
        showToast(`${file.name}: ${toAdminError(err).message}`, 'error', 6000);
      } finally {
        setUploading(n => Math.max(0, n - 1));
      }
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div>
      {error && (
        <p className="mb-2 text-xs text-admin-bad" role="alert">
          {error}
        </p>
      )}
      <ul
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4"
        aria-label="Additional images"
      >
        {items.map((g, i) => (
          <li
            key={g.uid}
            draggable
            onDragStart={() => setDragFrom(i)}
            onDragOver={e => {
              e.preventDefault();
              setDragOver(i);
            }}
            onDragLeave={() => setDragOver(o => (o === i ? null : o))}
            onDrop={e => {
              e.preventDefault();
              if (dragFrom !== null) setItems(list => move(list, dragFrom, i));
              setDragFrom(null);
              setDragOver(null);
            }}
            onDragEnd={() => {
              setDragFrom(null);
              setDragOver(null);
            }}
            className={cx(
              'overflow-hidden rounded-lg border bg-admin-surface',
              dragOver === i && dragFrom !== i ? 'border-admin-accent' : 'border-admin-border',
              dragFrom === i && 'opacity-50',
            )}
          >
            <div className="relative aspect-[4/5] cursor-grab bg-admin-subtle active:cursor-grabbing">
              <img src={g.url} alt={g.alt || ''} className="h-full w-full object-cover" />
              <span className="absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">
                {i + 1}
              </span>
            </div>
            <div className="space-y-1.5 p-2">
              <Input
                aria-label={`Alt text for image ${i + 1}`}
                placeholder="Alt text (describe the photo)"
                value={g.alt}
                maxLength={LIMITS.altText}
                onChange={e =>
                  setItems(list =>
                    list.map(x => (x.uid === g.uid ? { ...x, alt: e.target.value } : x)),
                  )
                }
                className="h-8 text-xs"
              />
              <div className="flex items-center justify-between">
                <div className="flex">
                  <IconButton
                    label={`Move image ${i + 1} earlier`}
                    disabled={i === 0}
                    onClick={() => setItems(list => move(list, i, i - 1))}
                    className="h-8 w-8"
                  >
                    <ArrowLeft size={14} />
                  </IconButton>
                  <IconButton
                    label={`Move image ${i + 1} later`}
                    disabled={i === items.length - 1}
                    onClick={() => setItems(list => move(list, i, i + 1))}
                    className="h-8 w-8"
                  >
                    <ArrowRight size={14} />
                  </IconButton>
                </div>
                <IconButton
                  label={`Remove image ${i + 1}`}
                  onClick={() => setItems(list => list.filter(x => x.uid !== g.uid))}
                  className="h-8 w-8 hover:text-admin-bad"
                >
                  <X size={14} />
                </IconButton>
              </div>
            </div>
          </li>
        ))}
        {Array.from({ length: uploading }).map((_, i) => (
          <li
            key={`up-${i}`}
            className="flex aspect-[4/5] items-center justify-center rounded-lg border border-dashed border-admin-border"
          >
            <Loader2 size={18} className="animate-spin text-admin-faint" aria-hidden />
            <span className="sr-only">Uploading</span>
          </li>
        ))}
        {room > uploading && (
          <li>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex aspect-[4/5] w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-admin-border text-xs text-admin-muted hover:border-admin-accent/60 hover:text-admin-text"
            >
              <ImagePlus size={20} aria-hidden />
              Add images
              <span className="text-[11px] text-admin-faint">JPG, PNG, WebP · 5 MB</span>
            </button>
          </li>
        )}
      </ul>
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={e => void add(e.target.files)}
      />
    </div>
  );
}

function SizesEditor({
  draft,
  errors,
  isNew,
  canStock,
  savedSizes,
  onToggle,
  onChange,
  onAdjust,
}: {
  draft: ProductDraft;
  errors: DraftErrors;
  isNew: boolean;
  canStock: boolean;
  /** Sizes stored for this product, so a removed one can be put back with a click. */
  savedSizes: string[];
  onToggle: (size: Size) => void;
  onChange: (size: Size, patch: Partial<ProductDraft['sizes'][number]>) => void;
  onAdjust: (size: Size) => void;
}) {
  const [custom, setCustom] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const selected = new Set(draft.sizes.map(s => s.size.toUpperCase()));
  // Letter sizes, the product's saved sizes and any size typed in this edit.
  const options = sortedSizes([...STANDARD_SIZES, ...savedSizes, ...draft.sizes.map(s => s.size)]);
  const totalStock = draft.sizes.reduce(
    (sum, s) => sum + (s.existing ? s.stock : Number(s.initial) || 0),
    0,
  );
  const colorCount = draft.colors.length;

  const addCustom = () => {
    const label = normalizeSizeLabel(custom);
    if (!label) return;
    if (!SIZE_LABEL_RE.test(label)) {
      setCustomError('Use 1–12 letters, numbers, spaces or . / + - (for example 32 or ONE SIZE).');
      return;
    }
    if (selected.has(label)) {
      setCustomError(`Size ${label} is already offered.`);
      return;
    }
    setCustomError(null);
    setCustom('');
    onToggle(label);
  };

  return (
    <div data-field="sizes" className="space-y-4">
      {errors.sizes && (
        <p className="text-xs text-admin-bad" role="alert">
          {errors.sizes}
        </p>
      )}
      <div role="group" aria-label="Sizes offered" className="flex flex-wrap gap-2">
        {options.map(size => {
          const on = selected.has(size.toUpperCase());
          return (
            <button
              key={size}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(size)}
              className={cx(
                'h-9 min-w-[48px] rounded-lg border px-3 text-sm font-medium transition-colors',
                on
                  ? 'border-admin-primary bg-admin-primary text-admin-primary-fg'
                  : 'border-admin-border text-admin-muted hover:text-admin-text',
              )}
            >
              {size}
            </button>
          );
        })}
      </div>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Another size, for example 32"
            aria-invalid={customError ? true : undefined}
            aria-describedby={customError ? 'custom-size-error' : undefined}
            placeholder="Other size, e.g. 32"
            maxLength={12}
            value={custom}
            onChange={e => {
              setCustom(e.target.value);
              if (customError) setCustomError(null);
            }}
            onKeyDown={e => {
              // Enter adds the size instead of submitting the product form.
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustom();
              }
            }}
            className="h-9 w-44"
          />
          <Button
            size="sm"
            icon={<Plus size={13} aria-hidden />}
            onClick={addCustom}
            disabled={!custom.trim()}
          >
            Add size
          </Button>
        </div>
        {customError && (
          <p id="custom-size-error" className="mt-1 text-xs text-admin-bad" role="alert">
            {customError}
          </p>
        )}
      </div>
      {draft.sizes.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm">
            <thead>
              <tr className="border-b border-admin-border text-left text-xs text-admin-muted">
                <th className="py-2 pr-3 font-medium">Size</th>
                <th className="py-2 pr-3 font-medium">Stock</th>
                <th className="py-2 pr-3 font-medium">Low-stock alert at</th>
                <th className="py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {draft.sizes.map(s => {
                const err = errors[`size:${s.size}`];
                const threshold = Number(s.threshold);
                const low = s.existing && s.stock > 0 && s.stock <= threshold;
                return (
                  <tr
                    key={s.size}
                    className="border-b border-admin-border/60 align-top"
                    data-field={`size:${s.size}`}
                  >
                    <td className="py-2 pr-3 font-medium text-admin-text">{s.size}</td>
                    <td className="py-2 pr-3">
                      {s.existing ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="nv-num text-admin-text">{s.stock}</span>
                          {s.stock === 0 ? (
                            <Badge tone="bad">Out</Badge>
                          ) : low ? (
                            <Badge tone="warn">Low</Badge>
                          ) : null}
                        </span>
                      ) : (
                        <Input
                          aria-label={`Opening stock for ${s.size}`}
                          type="number"
                          min={0}
                          max={LIMITS.stock}
                          step={1}
                          inputMode="numeric"
                          placeholder="0"
                          value={s.initial}
                          disabled={!isNew && !canStock}
                          onChange={e => onChange(s.size, { initial: e.target.value })}
                          className="h-8 w-24"
                        />
                      )}
                      {err && (
                        <p className="mt-1 text-xs text-admin-bad" role="alert">
                          {err}
                        </p>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        aria-label={`Low-stock alert threshold for ${s.size}`}
                        type="number"
                        min={0}
                        max={LIMITS.threshold}
                        step={1}
                        inputMode="numeric"
                        value={s.threshold}
                        onChange={e => onChange(s.size, { threshold: e.target.value })}
                        className="h-8 w-24"
                      />
                    </td>
                    <td className="py-2 text-right">
                      {s.existing && canStock && (
                        <Button
                          size="sm"
                          icon={<PackagePlus size={13} aria-hidden />}
                          onClick={() => onAdjust(s.size)}
                        >
                          Adjust stock
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-admin-muted">
        {draft.sizes.length === 0
          ? 'Choose the sizes this product comes in.'
          : `${draft.sizes.length} size${draft.sizes.length === 1 ? '' : 's'}${
              colorCount
                ? ` × ${colorCount} color${colorCount === 1 ? '' : 's'} = ${
                    draft.sizes.length * colorCount
                  } variants`
                : ''
            } · ${totalStock} unit${totalStock === 1 ? '' : 's'} in stock. `}
        {draft.sizes.some(s => s.existing) &&
          'Stock changes are saved straight away through the inventory ledger, not with the Save button.'}
        {!isNew &&
          !canStock &&
          draft.sizes.some(s => !s.existing) &&
          ' Your role cannot add stock, so new sizes start at 0.'}
      </p>
    </div>
  );
}

function TagInput({
  tags,
  onChange,
  error,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
  error?: string;
}) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const parts = raw
      .split(',')
      .map(t => t.trim().toLowerCase())
      .filter(Boolean)
      .map(t => t.slice(0, LIMITS.tag));
    if (parts.length === 0) return;
    const next = [...tags];
    for (const p of parts) if (!next.includes(p) && next.length < LIMITS.tags) next.push(p);
    onChange(next);
    setText('');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(text);
    } else if (e.key === 'Backspace' && !text && tags.length) {
      onChange(tags.slice(0, -1));
    }
  };
  return (
    <Field
      label="Tags"
      htmlFor="product-tags"
      error={error}
      hint={`Press Enter to add. ${tags.length}/${LIMITS.tags}`}
    >
      <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-admin-border bg-admin-surface px-2 py-1.5 focus-within:ring-2 focus-within:ring-admin-accent/40">
        {tags.map(t => (
          <span
            key={t}
            className="inline-flex items-center gap-1 rounded bg-admin-subtle px-1.5 py-0.5 text-xs text-admin-text"
          >
            {t}
            <button
              type="button"
              aria-label={`Remove tag ${t}`}
              onClick={() => onChange(tags.filter(x => x !== t))}
              className="text-admin-faint hover:text-admin-bad"
            >
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          id="product-tags"
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => add(text)}
          maxLength={LIMITS.tag}
          disabled={tags.length >= LIMITS.tags}
          className="min-w-[100px] flex-1 bg-transparent text-sm text-admin-text outline-none placeholder:text-admin-faint"
          placeholder={tags.length ? '' : 'e.g. summer, oversized'}
        />
      </div>
    </Field>
  );
}

function SeoPreview({ draft }: { draft: ProductDraft }) {
  const host = typeof window !== 'undefined' ? window.location.host : 'nerveey.shop';
  const title = (draft.seo_title.trim() || draft.name.trim() || 'Product name').slice(0, 70);
  const description = (
    draft.seo_description.trim() ||
    draft.short_description.trim() ||
    draft.description.trim()
  ).slice(0, 170);
  return (
    <div className="rounded-lg border border-admin-border p-3" aria-label="Search result preview">
      <p className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-admin-faint">
        <Search size={11} aria-hidden /> Preview
      </p>
      <p className="truncate text-xs text-admin-muted">
        {host} › product › {draft.slug || '…'}
      </p>
      <p className="truncate text-base text-admin-accent">{title}</p>
      <p className="line-clamp-2 text-sm text-admin-muted">
        {description || 'Add a description so search engines have something to show.'}
      </p>
    </div>
  );
}
