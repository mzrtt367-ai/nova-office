-- Nova Office - the account pool. Run AFTER supabase/schema.sql.
-- Creates 51 accounts: mizo (admin) plus nova01..nova50, each with the password in the
-- credential list handed over with this build. Passwords are hashed here with bcrypt and
-- cannot be read back; the admin panel can issue a new one at any time.
-- Safe to run again: accounts that already exist are skipped.

do $$
declare
  r record;
  uid uuid;
  creds (username text, password text, role text)[] := array[
    ('nova01', 'k33znq8u2jxx', 'user'),
    ('nova02', 'w3my4a3h62g2', 'user'),
    ('nova03', 'gh7hfj7f25qz', 'user'),
    ('nova04', 'xbjyvpq5jqj8', 'user'),
    ('nova05', 'hq4xer39vvvd', 'user'),
    ('nova06', '7d7gpkbbvf4a', 'user'),
    ('nova07', 'tdvzgumtgnv9', 'user'),
    ('nova08', 'ck3upz8687e7', 'user'),
    ('nova09', 'zf8vsjx6642d', 'user'),
    ('nova10', 'zgjpf3xb33en', 'user'),
    ('nova11', 'vnt6rek23wuv', 'user'),
    ('nova12', 'gjt9xr3yummb', 'user'),
    ('nova13', 'jc8jdx6fhhgr', 'user'),
    ('nova14', 'dgzqcypp7gcj', 'user'),
    ('nova15', 'hmxp6atznjq4', 'user'),
    ('nova16', 'rst85hbw4vxq', 'user'),
    ('nova17', 'd5xmdxxrputt', 'user'),
    ('nova18', '932pj54budhd', 'user'),
    ('nova19', 'defu3tjmf2vz', 'user'),
    ('nova20', 'tgxauqvdra6u', 'user'),
    ('nova21', '3bbydssjn28v', 'user'),
    ('nova22', 'j4gy3tnmbw87', 'user'),
    ('nova23', '39pxy7zfhe8d', 'user'),
    ('nova24', 'k3g6rcqw72n6', 'user'),
    ('nova25', 't8z4v5y3n7tu', 'user'),
    ('nova26', '7qac5uew258u', 'user'),
    ('nova27', 'anqk3dp9wwhp', 'user'),
    ('nova28', 'hrx4b8dp66js', 'user'),
    ('nova29', 'ryr7jczzfp3b', 'user'),
    ('nova30', 'tmwznjfzbdd6', 'user'),
    ('nova31', 'hn3y4ww59s36', 'user'),
    ('nova32', 'njsk9xamjtym', 'user'),
    ('nova33', '7tmty2vkhkgp', 'user'),
    ('nova34', 'bdujmgtjcug8', 'user'),
    ('nova35', 'pdspaj4c5v23', 'user'),
    ('nova36', 'smre658neq28', 'user'),
    ('nova37', 'fvga5zrmc3px', 'user'),
    ('nova38', 'pfpvv946sunq', 'user'),
    ('nova39', 'bqawqczcb2j8', 'user'),
    ('nova40', 't2pwdtxgrnht', 'user'),
    ('nova41', 'k4kag83evv3k', 'user'),
    ('nova42', '24gtzjugzczg', 'user'),
    ('nova43', '4dyrb8844xbf', 'user'),
    ('nova44', 'nu7bnc5rktxj', 'user'),
    ('nova45', 'p5ktj4kzkkyg', 'user'),
    ('nova46', 'zfspuyayxk62', 'user'),
    ('nova47', 'bw9u9e9mdy8a', 'user'),
    ('nova48', 'kb7tjhwfegva', 'user'),
    ('nova49', 'rku7wzydmpak', 'user'),
    ('nova50', 'zjpk3k96qm3c', 'user'),
    ('mizo', 'vtmjtg3aevx49f', 'admin')
  ];
  foreach r in array creds loop
    if exists (select 1 from public.profiles where username = r.username) then
      continue;
    end if;
    uid := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous
    ) values (
      '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
      r.username || '@accounts.novaoffice.app',
      extensions.crypt(r.password, extensions.gen_salt('bf')),
      now(), now(), now(),
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
      jsonb_build_object('username', r.username), false, false
    );
    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), uid, uid::text,
      jsonb_build_object('sub', uid::text, 'email', r.username || '@accounts.novaoffice.app'),
      'email', null, now(), now()
    );
    insert into public.profiles (id, username, email, role)
    values (uid, r.username, r.username || '@accounts.novaoffice.app', r.role);
  end loop;
end $$;

-- Check it: 51 rows, one admin.
-- select username, role, active from public.profiles order by username;
