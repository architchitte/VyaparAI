-- 002_demo: festivals + extra festival boosts used by the demo data and restock forecasting.
-- Idempotent: safe to run any number of times.

insert into public.festivals (name, date, region) values
  ('Makar Sankranti',  '2026-01-14', 'IN'),
  ('Holi',             '2026-03-04', 'IN'),
  ('Ganesh Chaturthi', '2026-09-14', 'IN'),
  ('Navratri',         '2026-10-11', 'IN'),
  ('Diwali',           '2026-11-08', 'IN'),
  ('Makar Sankranti',  '2027-01-14', 'IN')
on conflict (name, date) do nothing;

insert into public.festival_boosts (festival, category, multiplier, days_before) values
  ('Makar Sankranti', 'moongfali',   2.5,  7),
  ('Makar Sankranti', 'kite_thread', 4.0, 10),
  ('Holi',            'colours',     4.0,  5),
  ('Holi',            'sweets',      2.0,  3),
  ('Diwali',          'sweets',      2.5,  7)
on conflict (festival, category) do nothing;
