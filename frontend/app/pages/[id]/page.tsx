import { notFound } from 'next/navigation';
import Pages from '../pages';

export default async function PageDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  return <Pages key={id} id={id} />;
}
