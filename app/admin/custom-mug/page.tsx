import { getAdminUser } from '@/app/_lib/adminAuth';
import { createServerSupabase } from '@/app/_lib/supabase';
import CustomMugAdminClient from './CustomMugAdminClient';

export const dynamic = 'force-dynamic';

async function getData() {
  const supabase = createServerSupabase();

  const [glazesRes, shapesRes, examplesRes] = await Promise.all([
    supabase.from('glazes').select('id, name, slug, note, colour, active').order('name'),
    supabase.from('mug_shapes').select('id, name, slug, description, price_pence, active').order('name'),
    supabase.storage.from('mug-examples').list('', { limit: 50, sortBy: { column: 'name', order: 'asc' } }),
  ]);

  return {
    glazes: glazesRes.data ?? [],
    shapes: shapesRes.data ?? [],
    examples: (examplesRes.data ?? []).filter((f) => !f.name.startsWith('.') && f.id !== null),
  };
}

export default async function CustomMugAdminPage() {
  // Load nothing until the server has confirmed an admin is logged in
  if (!(await getAdminUser())) return null;

  const { glazes, shapes, examples } = await getData();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;

  return (
    <div className="bg-background text-foreground px-6 pt-16 pb-24">
      <div className="max-w-xl mx-auto space-y-8">
        <h1 className="text-3xl tracking-tight">CUSTOM MUG BUILDER</h1>
        <p className="text-muted-foreground">
          Manage glazes, types, tile photos and example images.
        </p>
        <CustomMugAdminClient
          glazes={glazes}
          shapes={shapes}
          examples={examples}
          supabaseUrl={supabaseUrl}
        />
      </div>
    </div>
  );
}
