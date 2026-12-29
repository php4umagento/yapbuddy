import Link from "next/link";

export default function Setup() {
  return <article className="product-shell">
    <h1>Run your own YapBuddy</h1>
    <ol>
      <li>Install Docker with Compose and run <code>./setup.sh</code> in the checkout.</li>
      <li><Link href="/account">Create your owner</Link> using the terminal token. Run <code>./yapbuddy seal</code>.</li>
      <li><Link href="/server">Configure voice</Link> and test your providers.</li>
      <li><Link href="/account?tab=buddy">Choose a buddy</Link> and <Link href="/talk">try Talk</Link> in your browser.</li>
      <li>With a trusted HTTPS domain, <Link href="/setup/flash">flash your Stick</Link> and <Link href="/devices">pair it</Link>.</li>
    </ol>
    <p>Run <code>./yapbuddy doctor</code> for diagnostics and <code>./yapbuddy backup</code> to save a private archive. See docs/SELF_HOSTING.md for restore instructions.</p>
  </article>;
}
