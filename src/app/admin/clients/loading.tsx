import PageSkeleton from "@/components/PageSkeleton";

/* Shown the moment a link is clicked, while the server works. Without it the
   browser sits on the previous page and every navigation feels like a stall. */
export default function Loading() {
  return <PageSkeleton />;
}
