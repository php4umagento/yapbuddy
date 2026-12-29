import { t, type MessageKey, type MessageVars } from "@yapbuddy/i18n";
import { AGENT_PLUGIN_SOURCE, AGENT_SETUP_PATH } from "@/lib/agentIntegrations";
import { pageMetadata } from "@/lib/seo";
import { requestLocale } from "@/lib/server";

const HERMES_INSTALL = `tar -xzf yapbuddy-hermes-source.tar.gz
mkdir -p ~/.hermes/plugins/yapbuddy
cp -R hermes-yapbuddy/. ~/.hermes/plugins/yapbuddy/
python -m pip install -r hermes-yapbuddy/requirements.txt`;

const HERMES_RUN = `export YAPBUDDY_CORE_URL="YOUR_CORE_URL"
export YAPBUDDY_ACCOUNT_ID="YOUR_ACCOUNT_ID"
export YAPBUDDY_PAIR_TOKEN="YOUR_PAIR_TOKEN"
hermes gateway run`;

const OPENCLAW_INSTALL = `tar -xzf yapbuddy-openclaw-source.tar.gz
cd openclaw-yapbuddy
npm ci
package_file=$(npm pack --silent)
openclaw plugins install "npm-pack:./$package_file"`;

const OPENCLAW_CONFIG = `{
  "channels": {
    "yapbuddy": {
      "enabled": true,
      "coreUrl": "YOUR_CORE_URL",
      "accountId": "YOUR_ACCOUNT_ID",
      "pairToken": "YOUR_PAIR_TOKEN"
    }
  }
}`;

export const generateMetadata = () => pageMetadata("integrations", AGENT_SETUP_PATH);

export default async function AgentSetupPage() {
  const locale = await requestLocale();
  const tr = (key: MessageKey, vars?: MessageVars) => t(locale, key, vars);
  const save = tr("account.agentSave");
  const test = tr("account.agentTest");
  const accountsLabel = tr("landing.agentsSetup");
  const credentials = {
    url: tr("account.agentCoreUrl"),
    account: tr("account.agentAccountId"),
    token: tr("account.agentPairToken"),
  };
  const twoWay = tr("account.direction.two_way");

  return (
    <div className="site-doc guide-integrations">
      <header className="selfhost-hero">
        <h1 className="landing-title">{tr("meta.integrations.title")}</h1>
        <p className="muted landing-lede">{tr("meta.integrations.desc")}</p>
        <nav className="guide-integrations-jump" aria-label={tr("meta.integrations.title")}>
          <a href="#hermes">Hermes Agent</a>
          <a href="#openclaw">OpenClaw</a>
          <a href="#pipedream">Pipedream</a>
          <a href="#webhook">Webhook</a>
        </nav>
        <a className="btn-primary" href="/account?tab=brain">{accountsLabel}</a>
      </header>

      <section id="hermes" aria-labelledby="guide-hermes-title">
        <h2 id="guide-hermes-title" className="landing-h2">Hermes Agent</h2>
        <a href="https://hermesagent.com/docs/getting-started/installation" target="_blank" rel="noopener noreferrer">
          {tr("agentGuide.installProvider", { provider: "Hermes Agent" })} ↗
        </a>
        <ol>
          <li>{tr("agentGuide.pickPlugin", { provider: "Hermes", direction: twoWay, save })}</li>
          <li>
            <p>{tr("agentGuide.hermesInstall")}</p>
            <a href={AGENT_PLUGIN_SOURCE.hermes} download>{tr("landing.agentsDownload")}</a>
            <pre><code>{HERMES_INSTALL}</code></pre>
          </li>
          <li>
            <p>{tr("agentGuide.hermesRun", credentials)}</p>
            <pre><code>{HERMES_RUN}</code></pre>
          </li>
          <li>{tr("agentGuide.pluginTest", { online: tr("account.agentPluginOnline"), test })}</li>
        </ol>
      </section>

      <section id="openclaw" aria-labelledby="guide-openclaw-title">
        <h2 id="guide-openclaw-title" className="landing-h2">OpenClaw</h2>
        <a href="https://docs.openclaw.ai/install/" target="_blank" rel="noopener noreferrer">
          {tr("agentGuide.installProvider", { provider: "OpenClaw" })} ↗
        </a>
        <ol>
          <li>{tr("agentGuide.pickPlugin", { provider: "OpenClaw", direction: twoWay, save })}</li>
          <li>
            <p>{tr("agentGuide.openclawInstall")}</p>
            <a href={AGENT_PLUGIN_SOURCE.openclaw} download>{tr("landing.agentsDownload")}</a>
            <pre><code>{OPENCLAW_INSTALL}</code></pre>
          </li>
          <li>
            <p>{tr("agentGuide.openclawConfig", credentials)}</p>
            <pre><code>{OPENCLAW_CONFIG}</code></pre>
          </li>
          <li>
            <pre><code>openclaw gateway restart</code></pre>
            {tr("agentGuide.pluginTest", { online: tr("account.agentPluginOnline"), test })}
          </li>
        </ol>
      </section>

      <section id="pipedream" aria-labelledby="guide-pipedream-title">
        <h2 id="guide-pipedream-title" className="landing-h2">Pipedream</h2>
        <ol>
          <li>
            {tr("agentGuide.pipedreamProject")}{" "}
            <a href="https://pipedream.com/docs/projects" target="_blank" rel="noopener noreferrer">
              {tr("agentGuide.projectLink")} ↗
            </a>
          </li>
          <li>
            {tr("agentGuide.pipedreamClient")}{" "}
            <a href="https://pipedream.com/settings/api" target="_blank" rel="noopener noreferrer">
              {tr("agentGuide.clientLink")} ↗
            </a>
          </li>
          <li>{tr("agentGuide.pipedreamSave", { direction: twoWay, save })}</li>
          <li>{tr("agentGuide.pipedreamTest", { connect: tr("account.agentPipedreamConnect"), test })}</li>
        </ol>
      </section>

      <section id="webhook" aria-labelledby="guide-webhook-title">
        <h2 id="guide-webhook-title" className="landing-h2">Webhook</h2>
        <ol>
          <li>{tr("agentGuide.webhookSelect", { direction: tr("account.direction.one_way") })}</li>
          <li>{tr("agentGuide.webhookSave", { save, test })}</li>
          <li>{tr("agentGuide.webhookTry")}</li>
        </ol>
        <p>{tr("agentGuide.webhookReply", { direction: twoWay, reply: '{ "speak": "Hello!" }' })}</p>
      </section>
    </div>
  );
}
