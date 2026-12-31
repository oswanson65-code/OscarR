-- Steady HQ roles. A new enum value can't be used in the transaction that adds it, so what they may do is in the next file.
alter type public.app_role add value if not exists 'general_manager';
alter type public.app_role add value if not exists 'employee';
alter type public.app_role add value if not exists 'subcontractor';
alter type public.app_role add value if not exists 'trainee';
