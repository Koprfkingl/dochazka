// Přístup k Supabase pro spolujízdu. Veškerá síťová komunikace je jen tady.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

let client = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.supabase?.createClient) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Nepodařilo se načíst knihovnu Supabase.'));
    document.head.appendChild(s);
  });
}

async function db() {
  if (client) return client;
  const base = new URL('..', import.meta.url);
  await loadScript(new URL('vendor/supabase.js', base).href);
  client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'dochazka.auth' },
  });
  return client;
}

function check({ data, error }) {
  if (error) throw translate(error);
  return data;
}

function translate(error) {
  const m = error.message || String(error);
  const map = [
    [/Invalid login credentials/i, 'Špatný e-mail nebo heslo.'],
    [/Email not confirmed/i, 'E-mail ještě není potvrzený.'],
    [/User already registered/i, 'Tento e-mail už je zaregistrovaný. Přihlas se.'],
    [/Password should be at least/i, 'Heslo musí mít aspoň 6 znaků.'],
    [/rate limit/i, 'Příliš mnoho pokusů, zkus to za chvíli.'],
    [/row-level security/i, 'Na tuto akci nemáš oprávnění.'],
    [/foreign key/i, 'Záznam se používá v jízdách nebo platbách, nejde smazat. Osobu můžeš zablokovat, auto vyřadit.'],
    [/duplicate key/i, 'Tento záznam už existuje.'],
    [/Failed to fetch|NetworkError/i, 'Nejsi připojený k internetu.'],
  ];
  for (const [re, txt] of map) if (re.test(m)) return new Error(txt);
  return new Error(m);
}

// ---------- přihlášení ----------

export async function getUser() {
  const c = await db();
  const { data } = await c.auth.getSession();
  return data.session?.user || null;
}

export async function onAuthChange(cb) {
  const c = await db();
  c.auth.onAuthStateChange((_event, session) => cb(session?.user || null));
}

export async function signIn(email, password) {
  const c = await db();
  return check(await c.auth.signInWithPassword({ email: email.trim().toLowerCase(), password })).user;
}

export async function signUp(email, password, name) {
  const c = await db();
  const data = check(await c.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: { data: { name: name.trim() }, emailRedirectTo: location.href.split('#')[0] },
  }));
  return { user: data.user, needsConfirm: !data.session };
}

export async function signOut() {
  const c = await db();
  await c.auth.signOut();
}

export async function changePassword(password) {
  const c = await db();
  check(await c.auth.updateUser({ password }));
}

// ---------- data ----------

export async function loadAll(sinceDate) {
  const c = await db();
  const [people, cars, rides, signups, payments] = await Promise.all([
    c.from('people').select('*').order('name'),
    c.from('cars').select('*').order('name'),
    c.from('rides').select('*, ride_passengers(person_id)').order('ride_date').order('created_at'),
    c.from('signups').select('*').gte('ride_date', sinceDate),
    c.from('payments').select('*').order('paid_on', { ascending: false }).order('created_at', { ascending: false }),
  ].map((p) => p.then(check)));
  return {
    people,
    cars,
    rides: rides.map(({ ride_passengers, ...r }) => ({ ...r, passengers: ride_passengers.map((x) => x.person_id) })),
    signups,
    payments,
  };
}

export async function saveRide(ride, passengers) {
  const c = await db();
  const { id, ...fields } = ride;
  let rideId = id;
  if (id) check(await c.from('rides').update(fields).eq('id', id));
  else rideId = check(await c.from('rides').insert(fields).select('id').single()).id;

  if (passengers) {
    const current = check(await c.from('ride_passengers').select('person_id').eq('ride_id', rideId)).map((x) => x.person_id);
    const remove = current.filter((p) => !passengers.includes(p));
    const add = passengers.filter((p) => !current.includes(p));
    if (remove.length) check(await c.from('ride_passengers').delete().eq('ride_id', rideId).in('person_id', remove));
    if (add.length) check(await c.from('ride_passengers').insert(add.map((person_id) => ({ ride_id: rideId, person_id }))));
    // kdo dostal místo, už ho nehledá
    if (add.length) {
      check(await c.from('signups').delete().eq('ride_date', ride.ride_date).eq('direction', ride.direction).in('person_id', add));
    }
  }
  return rideId;
}

export async function deleteRide(id) {
  const c = await db();
  check(await c.from('rides').delete().eq('id', id));
}

export async function joinRide(ride, personId) {
  const c = await db();
  check(await c.from('ride_passengers').insert({ ride_id: ride.id, person_id: personId }));
  check(await c.from('signups').delete().eq('ride_date', ride.ride_date).eq('direction', ride.direction).eq('person_id', personId));
}

export async function leaveRide(rideId, personId) {
  const c = await db();
  check(await c.from('ride_passengers').delete().eq('ride_id', rideId).eq('person_id', personId));
}

export async function addSignup(ride_date, direction, person_id) {
  const c = await db();
  check(await c.from('signups').upsert({ ride_date, direction, person_id }, { onConflict: 'ride_date,direction,person_id', ignoreDuplicates: true }));
}

export async function removeSignup(id) {
  const c = await db();
  check(await c.from('signups').delete().eq('id', id));
}

export async function addPayment(p) {
  const c = await db();
  check(await c.from('payments').insert(p));
}

export async function deletePayment(id) {
  const c = await db();
  check(await c.from('payments').delete().eq('id', id));
}

export async function saveCar(car) {
  const c = await db();
  const { id, ...fields } = car;
  if (id) check(await c.from('cars').update(fields).eq('id', id));
  else check(await c.from('cars').insert(fields));
}

export async function deleteCar(id) {
  const c = await db();
  check(await c.from('cars').delete().eq('id', id));
}

export async function savePerson(person) {
  const c = await db();
  const { id, ...fields } = person;
  if (fields.email) fields.email = fields.email.trim().toLowerCase();
  if (id) check(await c.from('people').update(fields).eq('id', id));
  else check(await c.from('people').insert(fields));
}

export async function deletePerson(id) {
  const c = await db();
  check(await c.from('people').delete().eq('id', id));
}
