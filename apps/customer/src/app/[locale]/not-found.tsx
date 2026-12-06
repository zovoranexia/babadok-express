import { NotFoundView } from "@/components/not-found-view";

// shown inside the normal layout (header and footer) whenever a page calls notFound()
export default function NotFound() {
  return <NotFoundView />;
}
