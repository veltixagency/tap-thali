update auth.users
   set encrypted_password = extensions.crypt('DemoPass1234', extensions.gen_salt('bf'))
 where email like '%.test';

update public.staff set must_change_password = true;