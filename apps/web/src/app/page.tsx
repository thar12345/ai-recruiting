import { Badge } from "@/components/ui/badge";

export default function Home() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <section className="flex w-full max-w-md flex-col gap-4">
        <Badge variant="secondary">Foundation ready</Badge>
        <div className="flex flex-col gap-2">
          <h1 className="font-heading text-3xl font-semibold tracking-tight">
            Provena OS
          </h1>
          <p className="text-muted-foreground">
            Application foundation is ready.
          </p>
        </div>
      </section>
    </main>
  );
}
