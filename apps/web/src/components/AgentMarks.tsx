"use client";

import Image from "next/image";
import Link from "@/components/LocalLink";
import { AGENT_INTEGRATIONS, AGENT_SETUP_PATH } from "@/lib/agentIntegrations";
import { useI18n } from "@/lib/i18n";

export function AgentMarks() {
  const { t } = useI18n();

  return (
    <section id="integrations" className="home-integrations" aria-labelledby="integrations-title">
      <header className="home-integrations-head">
        <h2 id="integrations-title">{t("landing.agentsLabel")}</h2>
        <p>{t("landing.agentsIntro")}</p>
        <Link href={AGENT_SETUP_PATH}>{t("agentGuide.link")} <span aria-hidden>→</span></Link>
      </header>

      <ul className="home-integrations-list" role="list">
        {AGENT_INTEGRATIONS.map((agent) => (
          <li className="home-integration" key={agent.id}>
            <a className="home-integration-provider" href={agent.url} target="_blank" rel="noopener noreferrer">
              <Image alt="" src={agent.logo} width={32} height={32} unoptimized />
              <span>{agent.name} <span aria-hidden>↗</span></span>
            </a>
            <p>{t(agent.description)}</p>
            {"source" in agent ? (
              <a className="home-integration-download" href={agent.source} download
                aria-label={`${agent.name} · ${t("landing.agentsDownload")}`}>
                {t("landing.agentsDownload")} <span aria-hidden>↓</span>
              </a>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
