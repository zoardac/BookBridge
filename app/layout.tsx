import "@fontsource-variable/dm-sans";
import "@fontsource/fraunces/500.css";
import "./style.css";
export const metadata = {
  title: "BookBridge · Family library",
  description: "A family reading dashboard",
  appleWebApp: { capable: true, title: "BookBridge" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
