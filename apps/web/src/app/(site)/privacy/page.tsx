import Link from "next/link";
export default function Privacy() {
  return <article className="product-shell">
    <h1>Privacy on this server</h1>
    <p>Your server stores memories, conversation history, device details and account data. The operator controls the database and backups.</p>
    <p>Transcription receives audio. The language model and connected agents can receive text, profile and memory. Speech synthesis receives the reply. OpenAI moderation can process text when its key is configured. Search and weather can send queries and locations outside this server.</p>
    <p><Link href="/server">Check active providers and telemetry</Link> or <Link href="/account?tab=access">export or delete your account</Link>. Deleting the account does not erase backups or data held by external services.</p>
  </article>;
}
