import { useCallback, useEffect, useMemo, useState } from 'react'
import { Star, CheckCircle2, Clock3, XCircle, RotateCcw } from 'lucide-react'
import { supabase } from './lib/supabase'

type Sale = {
  id: string
  listing_id: string
  seller_id: string
  buyer_id: string
  status: string
  listing_title?: string | null
  expires_at: string
  created_at: string
  listings?: { title?: string } | null
  buyer?: { full_name?: string } | null
  seller?: { full_name?: string } | null
}
type Review = {
  id: string
  sale_id: string
  rating: number
  comment: string | null
  created_at: string
  buyer?: { full_name?: string } | null
}

const dateLabel = (value: string) => new Date(value).toLocaleDateString('ar-DZ')
const errorLabel = (message: string) => {
  if (message.includes('buyer_must_have_messaged')) return 'يجب أن تكون هناك محادثة ورسالة واحدة على الأقل مع المشتري.'
  if (message.includes('sale_already_pending_or_completed')) return 'يوجد طلب بيع قائم أو عملية مكتملة لهذا الإعلان.'
  if (message.includes('listing_not_active')) return 'هذا الإعلان لم يعد نشطاً.'
  if (message.includes('review_already_submitted')) return 'سبق أن قيّمت هذه العملية.'
  if (message.includes('completed_purchase_required')) return 'التقييم متاح بعد تأكيد الطرفين فقط.'
  return 'تعذر تنفيذ العملية. حاول مجدداً.'
}

export function SellerSalesPanel({ initialTab = 'sales' }: { initialTab?: 'sales' | 'purchases' }) {
  const [userId, setUserId] = useState('')
  const [listings, setListings] = useState<any[]>([])
  const [conversations, setConversations] = useState<any[]>([])
  const [sales, setSales] = useState<Sale[]>([])
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [buyerChoices, setBuyerChoices] = useState<Record<string, string>>({})
  const [ratings, setRatings] = useState<Record<string, number>>({})
  const [comments, setComments] = useState<Record<string, string>>({})
  const [listingRatings, setListingRatings] = useState<Record<string, number>>({})
  const [listingComments, setListingComments] = useState<Record<string, string>>({})
  const [refresh, setRefresh] = useState(0)
  const [activeTab, setActiveTab] = useState<'sales' | 'purchases'>(initialTab)

  const load = useCallback(async () => {
    if (!supabase) return
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setUserId(''); return }
    setUserId(user.id)
    await supabase.rpc('expire_my_sales')
    const [listingResult, conversationResult, salesResult] = await Promise.all([
      supabase.from('listings').select('id,title,status,price_dzd').eq('seller_id', user.id).eq('status', 'active').order('created_at', { ascending: false }),
      supabase.from('conversations').select('id,listing_id,buyer_id,seller_id,message_count,buyer:profiles!conversations_buyer_id_fkey(full_name)').eq('seller_id', user.id).gt('message_count', 0).is('seller_deleted_at', null).is('buyer_deleted_at', null),
      supabase.from('sales').select('id,listing_id,listing_title,seller_id,buyer_id,status,expires_at,created_at,listings(title),buyer:profiles!sales_buyer_id_fkey(full_name),seller:profiles!sales_seller_id_fkey(full_name)').or('seller_id.eq.' + user.id + ',buyer_id.eq.' + user.id).order('created_at', { ascending: false }).limit(100)
    ])
    if (listingResult.error) setMessage('تعذر تحميل إعلاناتك: ' + listingResult.error.message)
    else setListings(listingResult.data || [])
    if (conversationResult.error) setMessage('تعذر تحميل محادثات المشترين.')
    else setConversations(conversationResult.data || [])
    if (salesResult.error) setMessage('تعذر تحميل عمليات البيع.')
    else setSales((salesResult.data || []) as Sale[])
  }, [])

  useEffect(() => { void load() }, [load, refresh])

  const conversationsFor = (listingId: string) => conversations.filter(c => c.listing_id === listingId)
  const pendingIncoming = sales.filter(s => s.buyer_id === userId && s.status === 'pending_buyer')
  const pendingOutgoing = sales.filter(s => s.seller_id === userId && s.status === 'pending_buyer')
  const reviewable = sales.filter(s => s.buyer_id === userId && s.status === 'completed')

  async function startSale(listingId: string) {
    const buyerId = buyerChoices[listingId]
    if (!supabase || !buyerId) { setMessage('اختر المشتري أولاً.'); return }
    setBusy(listingId); setMessage('')
    const { error } = await supabase.rpc('start_seller_sale', { p_listing_id: listingId, p_buyer_id: buyerId })
    setBusy('')
    if (error) { setMessage(errorLabel(error.message)); return }
    setMessage('أرسلنا طلب التأكيد للمشتري. الإعلان مخفي مؤقتاً حتى يرد.')
    setRefresh(v => v + 1)
  }

  async function respond(saleId: string, confirm: boolean) {
    if (!supabase) return
    const question = confirm ? 'هل تؤكد أنك استلمت المنتج وأتممت الشراء؟' : 'هل تريد رفض تأكيد عملية الشراء؟'
    if (!window.confirm(question)) return
    setBusy(saleId); setMessage('')
    const { data, error } = await supabase.rpc('respond_to_sale', { p_sale_id: saleId, p_confirm: confirm })
    setBusy('')
    if (error) { setMessage(errorLabel(error.message)); return }
    setMessage(data === 'completed' ? 'تم تأكيد العملية من الطرفين. يمكنك الآن تقييم البائع.' : data === 'rejected' ? 'تم رفض العملية وإعادة الإعلان إلى حالته السابقة.' : 'انتهت مهلة التأكيد.')
    setRefresh(v => v + 1)
  }

  async function cancel(saleId: string) {
    if (!supabase || !window.confirm('هل تريد إلغاء طلب تأكيد البيع؟')) return
    setBusy(saleId); setMessage('')
    const { error } = await supabase.rpc('cancel_seller_sale', { p_sale_id: saleId })
    setBusy('')
    if (error) { setMessage(errorLabel(error.message)); return }
    setMessage('تم إلغاء الطلب وإعادة الإعلان إلى حالته السابقة.')
    setRefresh(v => v + 1)
  }

  async function submitReview(saleId: string) {
    if (!supabase) return
    const rating = ratings[saleId] || 0
    if (rating < 1 || rating > 5) { setMessage('اختر عدد النجوم أولاً.'); return }
    setBusy(saleId); setMessage('')
    const { error } = await supabase.rpc('submit_seller_review', { p_sale_id: saleId, p_rating: rating, p_comment: comments[saleId] || null })
    setBusy('')
    if (error) { setMessage(errorLabel(error.message)); return }
    setMessage('شكراً لك، تم إرسال تقييمك بنجاح.')
    setRefresh(v => v + 1)
  }

  async function submitListingReview(saleId: string) {
    if (!supabase) return
    const rating = listingRatings[saleId] || 0
    if (rating < 1 || rating > 5) { setMessage('اختر عدد النجوم لتقييم الإعلان.'); return }
    setBusy(saleId + ':listing'); setMessage('')
    const { error } = await supabase.rpc('submit_listing_review', { p_sale_id: saleId, p_rating: rating, p_comment: listingComments[saleId] || null })
    setBusy('')
    if (error) { setMessage(error.message.includes('listing_review_already_submitted') ? 'سبق أن قيّمت هذا الإعلان في هذه العملية.' : errorLabel(error.message)); return }
    setMessage('شكراً لك، تم إرسال تقييم الإعلان بنجاح.')
    setRefresh(v => v + 1)
  }

  if (!userId) return <section className="mt-6 rounded-2xl border bg-white p-5"><h2 className="text-lg font-extrabold">تأكيد البيع وتقييم البائعين</h2><p className="mt-2 text-sm text-slate-500">سجّل الدخول لاستخدام نظام تأكيد عمليات البيع والتقييمات الموثّقة.</p></section>

  return <section className="mt-6 space-y-5">
    <div className="rounded-2xl border bg-white p-5">
      <div className="flex items-center justify-between gap-3"><div><h2 className="text-xl font-extrabold">مبيعاتي ومشترياتي</h2><p className="mt-1 text-sm text-slate-500">تابع عملياتك وأكّد البيع أو الشراء من الصفحة المناسبة.</p></div><button onClick={() => setRefresh(v => v + 1)} className="rounded-xl border p-2 text-slate-600" title="تحديث"><RotateCcw size={17}/></button></div>
      <div className="mt-4 grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1">
        <button type="button" onClick={() => setActiveTab('sales')} className={'rounded-xl px-3 py-3 text-sm font-extrabold transition '+(activeTab==='sales'?'bg-white text-[#0D4A3E] shadow-sm':'text-slate-500')}>مبيعاتي</button>
        <button type="button" onClick={() => setActiveTab('purchases')} className={'rounded-xl px-3 py-3 text-sm font-extrabold transition '+(activeTab==='purchases'?'bg-white text-[#0D4A3E] shadow-sm':'text-slate-500')}>مشترياتي {pendingIncoming.length>0&&<span className="mr-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] text-rose-700">{pendingIncoming.length}</span>}</button>
      </div>
      {message && <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    </div>

    {activeTab === 'sales' && <>
    <div className="rounded-2xl border bg-white p-5">
      <h3 className="font-extrabold">إعلاناتك النشطة — تسجيل عملية بيع</h3>
      <p className="mt-1 text-xs leading-6 text-slate-500">اختر المشتري من الأشخاص الذين راسلوك عبر محادثة الإعلان. سيُخفى الإعلان مؤقتاً حتى يؤكد المشتري أو يرفض.</p>
      {!listings.length ? <p className="mt-4 text-sm text-slate-500">لا توجد إعلانات نشطة حالياً.</p> : <div className="mt-4 space-y-3">{listings.map(item => {
        const choices = conversationsFor(item.id)
        return <div key={item.id} className="rounded-xl border border-slate-100 p-3">
          <b className="block text-sm">{item.title}</b><p className="mt-1 text-xs text-slate-500">{Number(item.price_dzd || 0).toLocaleString('ar-DZ')} دج</p>
          {!choices.length ? <p className="mt-2 text-xs text-slate-400">لا توجد محادثات مؤهلة لهذا الإعلان بعد.</p> : <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <select value={buyerChoices[item.id] || ''} onChange={e => setBuyerChoices(v => ({ ...v, [item.id]: e.target.value }))} className="min-w-0 flex-1 rounded-xl border p-3 text-sm">
              <option value="">اختر المشتري</option>
              {choices.map(c => <option key={c.buyer_id} value={c.buyer_id}>{c.buyer?.full_name || 'طالب'} — محادثة نشطة</option>)}
            </select>
            <button disabled={busy === item.id || !buyerChoices[item.id]} onClick={() => void startSale(item.id)} className="rounded-xl bg-[#0D4A3E] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{busy === item.id ? 'جارٍ الإرسال…' : 'تم البيع — أرسل التأكيد'}</button>
          </div>}
        </div>
      })}</div>}
    </div>

    </>}

    {activeTab === 'purchases' && <>
    {pendingIncoming.length > 0 && <div className="rounded-2xl border bg-white p-5">
      <h3 className="font-extrabold">طلبات تأكيد شراء بانتظارك ({pendingIncoming.length})</h3>
      <div className="mt-3 space-y-3">{pendingIncoming.map(s => <div key={s.id} className="rounded-xl border p-3">
        <b className="text-sm">{s.listings?.title || s.listing_title || 'إعلان'}</b><p className="mt-1 text-xs text-slate-500">البائع: {s.seller?.full_name || 'طالب'} · تنتهي المهلة: {dateLabel(s.expires_at)}</p>
        <div className="mt-3 flex flex-wrap gap-2"><button disabled={busy === s.id} onClick={() => void respond(s.id, true)} className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white"><CheckCircle2 size={16}/> نعم، اشتريت واستلمت المنتج</button><button disabled={busy === s.id} onClick={() => void respond(s.id, false)} className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-4 py-2 text-sm font-bold text-rose-700"><XCircle size={16}/> لا، لم تتم العملية</button></div>
      </div>)}</div>
    </div>}

    </>}

    {activeTab === 'sales' && pendingOutgoing.length > 0 && <div className="rounded-2xl border bg-white p-5">
      <h3 className="font-extrabold">طلبات البيع التي تنتظر المشتري ({pendingOutgoing.length})</h3>
      <div className="mt-3 space-y-3">{pendingOutgoing.map(s => <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
        <div><b className="text-sm">{s.listings?.title || 'إعلان'}</b><p className="mt-1 text-xs text-slate-500">المشتري: {s.buyer?.full_name || 'طالب'} · تنتهي: {dateLabel(s.expires_at)}</p></div>
        <button disabled={busy === s.id} onClick={() => void cancel(s.id)} className="rounded-xl border px-3 py-2 text-sm font-bold text-rose-700">إلغاء الطلب</button>
      </div>)}</div>
    </div>}

    {activeTab === 'purchases' && reviewable.length > 0 && <div className="rounded-2xl border bg-white p-5">
      <h3 className="font-extrabold">عمليات شراء مؤكدة — قيّم البائع</h3>
      <div className="mt-3 space-y-3">{reviewable.map(s => <div key={s.id} className="space-y-3"><ReviewCard sale={s} busy={busy === s.id} rating={ratings[s.id] || 0} comment={comments[s.id] || ''} onRating={value => setRatings(v => ({ ...v, [s.id]: value }))} onComment={value => setComments(v => ({ ...v, [s.id]: value }))} onSubmit={() => void submitReview(s.id)} /><ListingReviewCard sale={s} busy={busy === s.id + ':listing'} rating={listingRatings[s.id] || 0} comment={listingComments[s.id] || ''} onRating={value => setListingRatings(v => ({ ...v, [s.id]: value }))} onComment={value => setListingComments(v => ({ ...v, [s.id]: value }))} onSubmit={() => void submitListingReview(s.id)} /></div>)}</div>
    </div>}

    {activeTab === 'sales' && sales.filter(s => s.seller_id === userId && s.status === 'completed').length > 0 && <div className="rounded-2xl border bg-white p-5">
      <h3 className="font-extrabold">عمليات بيع مكتملة</h3>
      <div className="mt-3 space-y-2">{sales.filter(s => s.seller_id === userId && s.status === 'completed').map(s => <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl bg-emerald-50 p-3 text-sm"><span>{s.listings?.title || 'إعلان'} · {s.buyer?.full_name || 'طالب'}</span><span className="font-bold text-emerald-800">مؤكد</span></div>)}</div>
    </div>}
    {activeTab === 'purchases' && sales.filter(s => s.buyer_id === userId && s.status === 'completed').length > 0 && <div className="rounded-2xl border bg-white p-5">
      <h3 className="font-extrabold">مشتريات مكتملة</h3>
      <div className="mt-3 space-y-2">{sales.filter(s => s.buyer_id === userId && s.status === 'completed').map(s => <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl bg-emerald-50 p-3 text-sm"><span>{s.listings?.title || s.listing_title || 'إعلان'} · {s.seller?.full_name || 'طالب'}</span><span className="font-bold text-emerald-800">مؤكد</span></div>)}</div>
    </div>}
    {!pendingIncoming.length && !reviewable.length && activeTab === 'purchases' && <div className="rounded-2xl border border-dashed bg-white p-6 text-center text-sm text-slate-500">لا توجد مشتريات أو طلبات تأكيد حالياً.</div>}
  </section>
}

function ReviewCard({ sale, busy, rating, comment, onRating, onComment, onSubmit }: {
  sale: Sale; busy: boolean; rating: number; comment: string;
  onRating: (value: number) => void; onComment: (value: string) => void; onSubmit: () => void
}) {
  const [alreadyReviewed, setAlreadyReviewed] = useState(false)
  useEffect(() => {
    let alive = true
    async function check() {
      if (!supabase) return
      const { data } = await supabase.from('seller_reviews').select('id').eq('sale_id', sale.id).maybeSingle()
      if (alive) setAlreadyReviewed(Boolean(data))
    }
    void check()
    return () => { alive = false }
  }, [sale.id])
  if (alreadyReviewed) return <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="ml-1 inline" size={16}/> سبق أن قيّمت هذه العملية.</div>
  return <div className="rounded-xl border p-3">
    <b className="text-sm">{sale.listings?.title || 'إعلان'}</b><p className="mt-1 text-xs text-slate-500">البائع: {sale.seller?.full_name || 'طالب'}</p>
    <div className="mt-3 flex items-center gap-1" dir="ltr">{[1,2,3,4,5].map(n => <button key={n} type="button" onClick={() => onRating(n)} aria-label={n + ' نجوم'} className="rounded p-1"><Star size={25} className={n <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}/></button>)}</div>
    <textarea value={comment} onChange={e => onComment(e.target.value)} maxLength={500} rows={2} placeholder="اكتب تعليقاً اختيارياً (حتى 500 حرف)" className="mt-2 w-full rounded-xl border p-3 text-sm"/>
    <div className="mt-2 flex items-center justify-between gap-2"><span className="text-xs text-slate-400">{comment.length}/500</span><button disabled={busy || rating < 1} onClick={onSubmit} className="rounded-xl bg-[#0D4A3E] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? 'جارٍ الإرسال…' : 'إرسال التقييم'}</button></div>
  </div>
}

function ListingReviewCard({ sale, busy, rating, comment, onRating, onComment, onSubmit }: {
  sale: Sale; busy: boolean; rating: number; comment: string;
  onRating: (value: number) => void; onComment: (value: string) => void; onSubmit: () => void
}) {
  const [alreadyReviewed, setAlreadyReviewed] = useState(false)
  useEffect(() => {
    let alive = true
    async function check() {
      if (!supabase) return
      const { data } = await supabase.from('listing_reviews').select('id').eq('sale_id', sale.id).maybeSingle()
      if (alive) setAlreadyReviewed(Boolean(data))
    }
    void check()
    return () => { alive = false }
  }, [sale.id])
  if (alreadyReviewed) return <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="ml-1 inline" size={16}/> سبق أن قيّمت هذا الإعلان.</div>
  return <div className="rounded-xl border border-emerald-100 bg-emerald-50/30 p-3">
    <b className="text-sm">تقييم الإعلان: {sale.listings?.title || sale.listing_title || 'الإعلان'}</b>
    <p className="mt-1 text-xs text-slate-500">قيّم المنتج نفسه، وليس تعامل البائع.</p>
    <div className="mt-3 flex items-center gap-1" dir="ltr">{[1,2,3,4,5].map(n => <button key={n} type="button" onClick={() => onRating(n)} aria-label={n + ' نجوم'} className="rounded p-1"><Star size={25} className={n <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}/></button>)}</div>
    <textarea value={comment} onChange={e => onComment(e.target.value)} maxLength={500} rows={2} placeholder="اكتب تعليقك عن الإعلان (اختياري، حتى 500 حرف)" className="mt-2 w-full rounded-xl border p-3 text-sm"/>
    <div className="mt-2 flex items-center justify-between gap-2"><span className="text-xs text-slate-400">{comment.length}/500</span><button disabled={busy || rating < 1} onClick={onSubmit} className="rounded-xl bg-[#0D4A3E] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? 'جارٍ الإرسال…' : 'إرسال تقييم الإعلان'}</button></div>
  </div>
}

export function ListingReviewSummary({ listingId }: { listingId: string }) {
  const [reviews, setReviews] = useState<any[]>([])
  const [summary, setSummary] = useState<{ review_count: number; average_rating: number } | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    async function load() {
      if (!supabase) { setLoading(false); return }
      const [reviewResult, statsResult] = await Promise.all([
        supabase.from('listing_reviews').select('id,rating,comment,created_at,buyer:profiles!listing_reviews_buyer_id_fkey(full_name)').eq('listing_id', listingId).order('created_at', { ascending: false }).limit(100),
        supabase.from('listing_rating_stats').select('review_count,average_rating').eq('listing_id', listingId).maybeSingle()
      ])
      if (alive) {
        setReviews(reviewResult.error ? [] : (reviewResult.data || []))
        setSummary(statsResult.error ? null : statsResult.data as any)
        setLoading(false)
      }
    }
    void load()
    return () => { alive = false }
  }, [listingId])
  if (loading) return <div className="mt-4 rounded-2xl border bg-white p-4 text-sm text-slate-400">جارٍ تحميل تقييمات الإعلان…</div>
  const count = Number(summary?.review_count || 0)
  const average = Number(summary?.average_rating || 0)
  return <section className="mt-4 rounded-2xl border bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-extrabold">تقييمات هذا الإعلان</h2><p className="mt-1 text-xs text-slate-500">تقييمات من مشترين أكدوا إتمام البيع مع البائع.</p></div>
      <div className="text-left"><div className="flex items-center gap-1 text-xl font-black text-slate-900"><Star size={20} className="fill-amber-400 text-amber-400"/>{count ? average.toFixed(1) : '—'}</div><p className="text-xs text-slate-500">{count} تقييماً</p></div>
    </div>
    {!reviews.length ? <p className="mt-4 text-sm text-slate-500">لا توجد تقييمات لهذا الإعلان بعد.</p> : <div className="mt-4 space-y-3">{reviews.slice(0, 10).map(review => <article key={review.id} className="border-t border-slate-100 pt-3"><div className="flex items-center justify-between gap-3"><b className="text-sm">{review.buyer?.full_name || 'مشتري'}</b><span className="text-xs text-amber-500">{'★'.repeat(review.rating)}{'☆'.repeat(5-review.rating)}</span></div>{review.comment && <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">{review.comment}</p>}<p className="mt-1 text-[10px] text-slate-400">{dateLabel(review.created_at)}</p></article>)}</div>}
  </section>
}

export function SellerRatingSummary({ sellerId }: { sellerId: string }) {
  const [reviews, setReviews] = useState<Review[]>([])
  const [loading, setLoading] = useState(true)
  const [summary, setSummary] = useState<{ review_count: number; average_rating: number } | null>(null)
  useEffect(() => {
    let alive = true
    async function load() {
      if (!supabase) { setLoading(false); return }
      const [reviewResult, summaryResult] = await Promise.all([
        supabase.from('seller_reviews').select('id,sale_id,rating,comment,created_at,buyer:profiles!seller_reviews_buyer_id_fkey(full_name)').eq('seller_id', sellerId).order('created_at', { ascending: false }).limit(100),
        supabase.from('seller_rating_stats').select('review_count,average_rating').eq('seller_id', sellerId).maybeSingle()
      ])
      if (alive) { setReviews(reviewResult.error ? [] : (reviewResult.data || []) as Review[]); setSummary(summaryResult.error ? null : summaryResult.data as any); setLoading(false) }
    }
    void load()
    return () => { alive = false }
  }, [sellerId])
  const average = Number(summary?.average_rating || 0)
  const reviewCount = Number(summary?.review_count || 0)
  if (loading) return <div className="mt-4 rounded-2xl border bg-white p-4 text-sm text-slate-400">جارٍ تحميل تقييمات البائع…</div>
  return <section className="mt-4 rounded-2xl border bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-extrabold">تقييمات البائع</h2><p className="mt-1 text-xs text-slate-500">تقييمات مرتبطة بعمليات بيع أكدها الطرفان.</p></div><div className="text-left"><div className="flex items-center gap-1 text-xl font-black text-slate-900"><Star size={20} className="fill-amber-400 text-amber-400"/>{reviewCount ? average.toFixed(1) : '—'}</div><p className="text-xs text-slate-500">{reviewCount} تقييماً</p></div></div>
    {!reviews.length ? <p className="mt-4 text-sm text-slate-500">لم يحصل هذا البائع على تقييمات بعد.</p> : <div className="mt-4 space-y-3">{reviews.slice(0, 10).map(review => <article key={review.id} className="border-t border-slate-100 pt-3"><div className="flex items-center justify-between gap-3"><b className="text-sm">{review.buyer?.full_name || 'مشتري'}</b><span className="text-xs text-amber-500">{'★'.repeat(review.rating)}{'☆'.repeat(5-review.rating)}</span></div>{review.comment && <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">{review.comment}</p>}<p className="mt-1 text-[10px] text-slate-400">{dateLabel(review.created_at)}</p></article>)}</div>}
  </section>
}


export function SellerSalesPage({ initialTab }: { initialTab: 'sales' | 'purchases' }) {
  const title = initialTab === 'sales' ? 'مبيعاتي' : 'مشترياتي'
  const description = initialTab === 'sales'
    ? 'تابع عمليات البيع، اختر المشتري وأرسل طلب تأكيد إتمام الصفقة.'
    : 'راجع طلبات الشراء، أكد استلام المنتج، وقيّم البائع بعد اكتمال التأكيد.'
  return <main className="mx-auto max-w-4xl px-4 py-10" dir="rtl">
    <div className="mb-5">
      <a href="/Unisouk_biskra_v2/account" className="text-sm font-bold text-[#0D4A3E]">← العودة إلى حسابي</a>
      <h1 className="mt-3 text-3xl font-extrabold text-slate-900">{title}</h1>
      <p className="mt-2 text-sm leading-7 text-slate-500">{description}</p>
    </div>
    <SellerSalesPanel initialTab={initialTab}/>
  </main>
}
