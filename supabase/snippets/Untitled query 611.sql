update auth.users
   set encrypted_password = extensions.crypt('DemoPass1234', extensions.gen_salt('bf'))
 where email in ('admin@demo.test','owner@spicegarden.test','staff@spicegarden.test','owner@chaipoint.test');