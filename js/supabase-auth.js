import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm';

const SUPABASE_URL = 'https://famvsphhxnhpkpuwbksq.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_D06KoFAwgWXA9jCEsfDTTg_KNMTq2WH'; // gitleaks:allow -- Supabase publishable key; intentionally public, never a service-role secret.

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: 'akpf-daily-collection-auth-v1'
  }
});

export async function getWorkspaceContext() {
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user) return null;

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('user_id,gym_id,full_name,role,is_active')
    .eq('user_id', user.id)
    .single();

  if (profileError) throw new Error('Your account has no AK Pack Fitness profile yet: ' + profileError.message);
  if (!profile || !profile.is_active) throw new Error('Your AK Pack Fitness profile is inactive. Contact the workspace owner.');

  return { user, profile };
}

export async function signIn(email, password) {
  return supabase.auth.signInWithPassword({ email: email.trim(), password });
}

export async function signOut() {
  return supabase.auth.signOut();
}
