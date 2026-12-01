-- تعديل المالك لسجل معتمد يعيده إلى قيد المراجعة (بموافقة صاحب المنتج).
-- يحافظ على الحماية القائمة: لا يستطيع دور authenticated تمرير status
-- أو rejection_reason من العميل إطلاقًا.
-- السلوك:
--   سجل معتمد + تغيير فعلي في حقل عام (name/description/category_id/city/country)
--     → status='pending' ومسح rejection_reason.
--   تحديث بلا تغيير فعلي (IS DISTINCT FROM) → الحالة كما كانت.
--     ملاحظة: فرق مسافات فقط يُعدّ تغييرًا (لا تطبيع داخل الTrigger؛ أبسط خيار آمن).
--   سجل pending أو rejected → يبقى كما هو، مع بقاء منع تمرير الحالة.
--   الفحص مقيّد بـ auth.role()='authenticated'، فمسار الإدارة
--   (دوال service_role مع is_admin) غير متأثر.
create or replace function prevent_owner_status_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.role() = 'authenticated' then
    if old.status = 'approved'
       and (new.name is distinct from old.name
            or new.description is distinct from old.description
            or new.category_id is distinct from old.category_id
            or new.city is distinct from old.city
            or new.country is distinct from old.country) then
      new.status := 'pending';
      new.rejection_reason := null;
    else
      new.status := old.status;
      new.rejection_reason := old.rejection_reason;
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function prevent_owner_status_change() from public, anon, authenticated;
