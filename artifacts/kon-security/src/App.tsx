import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import {
  useGetKonGuildChannels,
  useGetKonGuildConfig,
  useGetKonGuildIncidents,
  useGetKonGuildOverview,
  useGetKonSession,
  useGetKonStatus,
  useHealthCheck,
  useLogoutKonSession,
  useUpdateKonGuildConfig,
  getGetKonGuildConfigQueryKey,
  getGetKonGuildOverviewQueryKey,
  getGetKonGuildChannelsQueryKey,
  getGetKonGuildIncidentsQueryKey,
  getGetKonSessionQueryKey,
} from '@workspace/api-client-react';
import type { KonChannel, KonGuild, KonIncident, KonSecurityConfig } from '@workspace/api-client-react';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  Activity, AlertCircle, ArrowRight, Bot, Check, ChevronDown, CircleHelp,
  Clock3, ExternalLink, FileClock, Fingerprint, Gauge, KeyRound, Link2,
  LogOut, MessageSquareText, Radio, RefreshCw, Settings2, Shield, ShieldAlert,
  ShieldCheck, SlidersHorizontal, Sparkles, UsersRound, WifiOff, X,
} from 'lucide-react';
import { Link, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';

const queryClient = new QueryClient();

function AppContent() {
  const queryCache = useQueryClient();
  const [, setLocation] = useLocation();
  const [selectedGuildId, setSelectedGuildId] = useState(() => {
    try { return window.localStorage.getItem('kon:selected-guild') ?? ''; } catch { return ''; }
  });
  const health = useHealthCheck();
  const status = useGetKonStatus();
  const session = useGetKonSession();
  const guilds = session.data?.guilds ?? [];
  const selectedGuild = guilds.find((guild) => guild.id === selectedGuildId) ?? null;
  const manageableGuild = Boolean(selectedGuild?.canManage);
  const guildId = selectedGuild?.id ?? '';
  const overview = useGetKonGuildOverview(guildId, {
    query: { enabled: Boolean(guildId && manageableGuild), queryKey: getGetKonGuildOverviewQueryKey(guildId) },
  });
  const config = useGetKonGuildConfig(guildId, {
    query: { enabled: Boolean(guildId && manageableGuild && selectedGuild?.botInGuild), queryKey: getGetKonGuildConfigQueryKey(guildId) },
  });
  const channels = useGetKonGuildChannels(guildId, {
    query: { enabled: Boolean(guildId && manageableGuild && selectedGuild?.botInGuild), queryKey: getGetKonGuildChannelsQueryKey(guildId) },
  });
  const incidents = useGetKonGuildIncidents(guildId, {
    query: { enabled: Boolean(guildId && manageableGuild && selectedGuild?.botInGuild), queryKey: getGetKonGuildIncidentsQueryKey(guildId) },
  });
  const logout = useLogoutKonSession({
    mutation: {
      onSuccess: async () => {
        await queryCache.invalidateQueries({ queryKey: getGetKonSessionQueryKey() });
        setSelectedGuildId('');
        try { window.localStorage.removeItem('kon:selected-guild'); } catch { /* armazenamento indisponível */ }
        setLocation('/');
      },
    },
  });

  const chooseGuild = (guild: KonGuild) => {
    setSelectedGuildId(guild.id);
    try { window.localStorage.setItem('kon:selected-guild', guild.id); } catch { /* armazenamento indisponível */ }
    setLocation('/');
  };

  if (session.isLoading || status.isLoading) return <LoadingScreen />;
  if (session.isError) return <FatalError title="Não foi possível carregar sua sessão" detail="Tente novamente. Se o problema continuar, entre de novo com sua conta Discord." onRetry={() => session.refetch()} />;

  if (!session.data?.authenticated || !session.data.user) {
    return (
      <LoginScreen
        loginUrl={session.data?.loginUrl || '/api/kon/auth/discord'}
        status={status.data}
        statusError={status.isError}
        healthLabel={health.data?.status}
      />
    );
  }

  const showManagement = Boolean(selectedGuild);
  const content = (
    <div className="app-shell min-h-[100dvh] md:flex">
      <Sidebar
        selectedGuild={selectedGuild}
        user={session.data.user}
        logoutBusy={logout.isPending}
        onLogout={() => logout.mutate()}
      />
      <main className="min-w-0 flex-1">
        <Topbar
          selectedGuild={selectedGuild}
          guilds={guilds}
          onChooseGuild={chooseGuild}
          userName={session.data.user.username}
        />
        <div className="mx-auto w-full max-w-[1440px] px-5 pb-12 pt-7 sm:px-8 lg:px-10">
          <Switch>
            <Route path="/">
              {!showManagement ? (
                <ServerSelection guilds={guilds} onChoose={chooseGuild} />
              ) : !selectedGuild?.canManage ? (
                <AccessDenied guild={selectedGuild!} />
              ) : (
                <OverviewPage guild={selectedGuild} overview={overview} status={status.data} statusError={status.isError} onRetry={() => overview.refetch()} />
              )}
            </Route>
            <Route path="/settings">
              {!selectedGuild ? <ServerSelection guilds={guilds} onChoose={chooseGuild} /> :
                !selectedGuild.canManage ? <AccessDenied guild={selectedGuild} /> :
                  !selectedGuild.botInGuild ? <DisconnectedBot guild={selectedGuild} status={status.data} /> :
                    <SettingsPage
                      guild={selectedGuild}
                      config={config.data}
                      isLoading={config.isLoading}
                      error={config.isError}
                      channels={channels.data ?? []}
                      channelsError={channels.isError}
                      onRetry={() => config.refetch()}
                      onRetryChannels={() => channels.refetch()}
                      guildId={guildId}
                    />}
            </Route>
            <Route path="/incidents">
              {!selectedGuild ? <ServerSelection guilds={guilds} onChoose={chooseGuild} /> :
                !selectedGuild.canManage ? <AccessDenied guild={selectedGuild} /> :
                  !selectedGuild.botInGuild ? <DisconnectedBot guild={selectedGuild} status={status.data} /> :
                    <IncidentsPage incidents={incidents.data} isLoading={incidents.isLoading} isError={incidents.isError} onRetry={() => incidents.refetch()} />}
            </Route>
            <Route component={NotFound} />
          </Switch>
          <footer className="mt-12 flex flex-col gap-2 border-t border-[#e4e0d5] pt-5 text-xs text-[#758184] sm:flex-row sm:items-center sm:justify-between">
            <span>Kon · moderação com contexto, sem promessas de certeza.</span>
            <span className="mono">Acesso restrito a equipes autorizadas</span>
          </footer>
        </div>
      </main>
    </div>
  );

  return content;
}

function Sidebar({ selectedGuild, user, logoutBusy, onLogout }: {
  selectedGuild: KonGuild | null; user: { username: string; avatarUrl: string | null };
  logoutBusy: boolean; onLogout: () => void;
}) {
  const [location] = useLocation();
  return (
    <aside className="sidebar flex w-full flex-col px-4 py-4 md:sticky md:top-0 md:h-[100dvh] md:w-[248px] md:shrink-0 md:px-5 md:py-6">
      <Link href="/" className="mb-5 flex items-center gap-3 px-2 md:mb-10" data-testid="link-inicio">
        <span className="grid h-10 w-10 place-items-center rounded-[14px] bg-[#91b99f] text-[#20363a]"><ShieldCheck size={21} strokeWidth={2.3} /></span>
        <span><span className="block font-serif text-[25px] leading-none tracking-[-.05em]">kon</span><span className="mt-1 block text-[9px] font-bold uppercase tracking-[.2em] text-[#aabbb4]">painel de proteção</span></span>
      </Link>
      <div className="mb-3 px-2 subtle-label !text-[#96aaa4]">Espaço de trabalho</div>
      <nav className="flex gap-1 md:flex-col" aria-label="Navegação principal">
        <Link href="/" className={`sidebar-link ${location === '/' ? 'active' : ''}`} data-testid="link-visao-geral">
          <Gauge size={18} /><span className="sidebar-label">Visão geral</span>
        </Link>
        <Link href="/settings" className={`sidebar-link ${location === '/settings' ? 'active' : ''}`} data-testid="link-configuracoes">
          <SlidersHorizontal size={18} /><span className="sidebar-label">Configurações</span>
        </Link>
        <Link href="/incidents" className={`sidebar-link ${location === '/incidents' ? 'active' : ''}`} data-testid="link-incidentes">
          <FileClock size={18} /><span className="sidebar-label">Incidentes</span>
        </Link>
      </nav>
      <div className="mt-5 hidden border-t border-[#3a5053] pt-5 md:block">
        <div className="px-2 subtle-label !text-[#96aaa4]">Servidor selecionado</div>
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-white/[.055] p-3" data-testid="status-servidor-selecionado">
          <ServerMark name={selectedGuild?.name ?? 'Sem servidor'} image={selectedGuild?.iconUrl ?? null} />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-[#f0eee3]">{selectedGuild?.name ?? 'Escolha um servidor'}</div>
            <div className="mt-1 text-[11px] text-[#aabbb4]">{selectedGuild ? (selectedGuild.botInGuild ? 'Kon conectado' : 'Kon não conectado') : 'Nenhum selecionado'}</div>
          </div>
        </div>
      </div>
      <div className="mt-3 border-t border-[#3a5053] pt-3 md:mt-auto md:block md:pt-5">
        <div className="flex items-center gap-3 px-2">
          {user.avatarUrl ? <img data-testid="img-avatar-usuario" className="h-9 w-9 rounded-full object-cover" src={user.avatarUrl} alt="" /> :
            <span data-testid="img-avatar-usuario" className="grid h-9 w-9 place-items-center rounded-full bg-[#506b67] text-xs font-bold">{user.username.slice(0, 2).toUpperCase()}</span>}
          <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{user.username}</div><div className="text-[11px] text-[#aabbb4]">Conta Discord</div></div>
          <button aria-label="Sair da conta" title="Sair" data-testid="button-sair" onClick={onLogout} disabled={logoutBusy} className="rounded-lg p-2 text-[#b6c5be] hover:bg-white/10 disabled:opacity-50">
            <LogOut size={17} />
          </button>
        </div>
      </div>
    </aside>
  );
}

function Topbar({ selectedGuild, guilds, onChooseGuild, userName }: {
  selectedGuild: KonGuild | null; guilds: KonGuild[]; onChooseGuild: (guild: KonGuild) => void; userName: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <header className="flex min-h-[76px] items-center justify-between gap-4 border-b border-[#e5e1d7] bg-[#f8f6ef] px-5 sm:px-8 lg:px-10">
      <div className="min-w-0">
        <div className="subtle-label">Área de moderação</div>
        <div className="mt-1 truncate text-sm font-semibold text-[#30464a]">{selectedGuild?.name ?? 'Selecione um servidor'}</div>
      </div>
      <div className="relative flex items-center gap-3">
        {selectedGuild && <span className={`hidden items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold sm:inline-flex ${selectedGuild.botInGuild ? 'bg-[#e4eee5] text-[#426d57]' : 'bg-[#f5e9d6] text-[#8b6734]'}`} data-testid="status-kon-conexao">
          <span className={`h-1.5 w-1.5 rounded-full ${selectedGuild.botInGuild ? 'bg-[#5b9976]' : 'bg-[#b8874a]'}`} />
          {selectedGuild.botInGuild ? 'Kon conectado' : 'Aguardando conexão'}
        </span>}
        <button onClick={() => setOpen(!open)} className="btn-secondary !px-3 !py-2" data-testid="button-alterar-servidor" aria-expanded={open}>
          <ServerMark name={selectedGuild?.name ?? 'Servidores'} image={selectedGuild?.iconUrl ?? null} small />
          <span className="hidden max-w-[130px] truncate sm:inline">{selectedGuild?.name ?? 'Servidores'}</span><ChevronDown size={15} />
        </button>
        {open && <div className="absolute right-0 top-[calc(100%+10px)] z-30 w-[min(310px,calc(100vw-32px))] overflow-hidden rounded-xl border border-[#dfdcd2] bg-[#fbfaf6] p-2 shadow-xl">
          <div className="px-3 py-2 subtle-label">Seus servidores</div>
          {guilds.length ? guilds.map((guild) => <button key={guild.id} data-testid={`button-servidor-${guild.id}`} onClick={() => { onChooseGuild(guild); setOpen(false); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-[#f0eee6]">
            <ServerMark name={guild.name} image={guild.iconUrl} small /><span className="min-w-0 flex-1 truncate text-sm font-semibold">{guild.name}</span>
            {guild.id === selectedGuild?.id && <Check size={16} className="text-[#4c8068]" />}
          </button>) : <div className="px-3 py-4 text-sm text-[#758184]">Nenhum servidor disponível.</div>}
        </div>}
        <span className="hidden text-xs text-[#728083] lg:inline">{userName}</span>
      </div>
    </header>
  );
}

function ServerMark({ name, image, small = false }: { name: string; image: string | null; small?: boolean }) {
  const size = small ? 'h-8 w-8 rounded-[10px]' : 'h-11 w-11 rounded-[14px]';
  return image ? <img src={image} alt="" className={`${size} shrink-0 object-cover`} /> :
    <span className={`${size} grid shrink-0 place-items-center bg-[#dce8dc] font-bold text-[#426d57] ${small ? 'text-[10px]' : 'text-xs'}`}>{name.slice(0, 2).toUpperCase()}</span>;
}

function LoadingScreen() {
  return <div className="app-shell flex min-h-[100dvh] items-center justify-center p-6">
    <div className="w-full max-w-[520px] rounded-2xl border border-[#e4e0d5] bg-[#fbfaf6] p-8">
      <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-[14px] bg-[#315d50] text-[#f7f5ee]"><ShieldCheck size={21} /></span><span className="font-serif text-2xl">kon</span></div>
      <div className="mt-8 skeleton h-5 w-44" /><div className="mt-3 skeleton h-3 w-72 max-w-full" />
      <div className="mt-8 grid grid-cols-2 gap-3"><div className="skeleton h-24" /><div className="skeleton h-24" /></div>
      <div className="mt-4 skeleton h-12 w-full" />
      <p className="mt-5 text-xs text-[#758184]" data-testid="status-carregando">Carregando ambiente seguro…</p>
    </div>
  </div>;
}

function FatalError({ title, detail, onRetry }: { title: string; detail: string; onRetry: () => void }) {
  return <div className="app-shell flex min-h-[100dvh] items-center justify-center p-6">
    <div className="panel max-w-lg p-8 text-center page-enter">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#f5e9d6] text-[#986d34]"><AlertCircle size={22} /></span>
      <h1 className="mt-5 font-serif text-2xl">{title}</h1><p className="mt-2 text-sm leading-6 text-[#728083]">{detail}</p>
      <button onClick={onRetry} className="btn-primary mt-6" data-testid="button-tentar-novamente"><RefreshCw size={16} /> Tentar novamente</button>
    </div>
  </div>;
}

function LoginScreen({ loginUrl, status, statusError, healthLabel }: {
  loginUrl: string; status?: { botOnline: boolean; botName: string | null; setupMessage: string | null; messageContentIntentRequired: boolean; oauthRedirectUri: string | null } | null;
  statusError: boolean; healthLabel?: string;
}) {
  const startLogin = () => { window.location.assign(loginUrl); };
  return <div className="app-shell min-h-[100dvh] overflow-hidden">
    <div className="grid min-h-[100dvh] lg:grid-cols-[1.05fr_.95fr]">
      <section className="relative flex flex-col justify-between overflow-hidden bg-[#24383d] px-7 py-8 text-[#f3f0e6] sm:px-12 sm:py-11 lg:px-[9vw]">
        <div className="absolute -right-24 top-28 h-[430px] w-[430px] rounded-full border border-[#789487]/20" />
        <div className="absolute -right-6 top-48 h-[290px] w-[290px] rounded-full border border-[#789487]/25" />
        <div className="absolute right-24 top-[270px] h-20 w-20 rounded-[24px] border border-[#91b99f]/40 bg-[#91b99f]/10" />
        <div className="relative flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-[15px] bg-[#91b99f] text-[#20363a]"><ShieldCheck size={23} /></span><span className="font-serif text-[29px] leading-none">kon</span></div>
        <div className="relative max-w-[560px] py-16 lg:py-24">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#779188]/40 bg-white/[.04] px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[.15em] text-[#b9d1c0]"><Fingerprint size={14} /> Acesso de moderação</div>
          <h1 className="font-serif text-[clamp(3.2rem,7vw,6.4rem)] leading-[.93] tracking-[-.055em]">Segurança<br />com contexto.</h1>
          <p className="mt-7 max-w-[400px] text-[15px] leading-7 text-[#c2ccc5]">Um espaço de trabalho para cuidar das regras da sua comunidade e acompanhar cada ação com clareza.</p>
          <div className="mt-12 flex items-center gap-4 border-t border-white/15 pt-5 text-sm text-[#aebdb6]">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-[#39534f] text-[#b2d0b8]"><Shield size={17} /></span>
            <span>A decisão continua nas mãos da sua equipe.</span>
          </div>
        </div>
        <div className="relative flex justify-between gap-4 text-[10px] uppercase tracking-[.16em] text-[#93a69e]"><span>Kon · Guardião da comunidade</span><span>Brasil</span></div>
      </section>
      <section className="flex items-center justify-center px-6 py-14 sm:px-12">
        <div className="w-full max-w-[430px] page-enter">
          <div className="subtle-label">Painel protegido</div>
          <h2 className="mt-3 font-serif text-[2.5rem] leading-tight tracking-[-.045em]">Entre para continuar</h2>
          <p className="mt-3 text-sm leading-6 text-[#718083]">Use sua conta Discord para acessar os servidores em que você tem permissão de moderação.</p>
          <button onClick={startLogin} data-testid="button-entrar-discord" className="btn-primary mt-8 w-full !py-4">
            <KeyRound size={17} /> Entrar com Discord <ArrowRight size={17} className="ml-auto" />
          </button>
          <div className="mt-4 flex gap-3 rounded-xl border border-[#e4e0d5] bg-[#fbfaf6] p-4">
            <CircleHelp size={17} className="mt-0.5 shrink-0 text-[#698c78]" />
            <p className="text-xs leading-5 text-[#728083]">O acesso é validado pelo Discord. O Kon não recebe sua senha e só mostra servidores que sua conta pode administrar.</p>
          </div>
          <div className="mt-9 space-y-3 border-t border-[#e4e0d5] pt-5">
            {statusError ? <div className="flex items-center gap-2 text-xs text-[#a45a4b]" data-testid="status-bot-erro"><WifiOff size={14} /> Não foi possível consultar o estado do Kon.</div> :
              <div className="flex items-center justify-between text-xs"><span className="flex items-center gap-2 text-[#718083]"><span className={`h-2 w-2 rounded-full ${status?.botOnline ? 'bg-[#5b9976]' : 'bg-[#b8874a]'}`} />{status?.botName ?? 'Kon'} no Discord</span><span className="font-semibold text-[#53665f]" data-testid="status-bot-online">{status?.botOnline ? 'Operacional' : 'Verificando conexão'}</span></div>}
            {status?.messageContentIntentRequired && <p className="text-xs leading-5 text-[#8b6734]" data-testid="status-intent-mensagem">A leitura de conteúdo de mensagens exige uma intenção habilitada no Discord.</p>}
            {status?.setupMessage && <p className="text-xs leading-5 text-[#718083]" data-testid="text-instrucao-configuracao">{status.setupMessage}</p>}
            {status?.oauthRedirectUri && <details className="rounded-xl border border-[#e4e0d5] bg-[#fbfaf6] p-3 text-xs" data-testid="details-redirect-discord">
              <summary className="cursor-pointer font-semibold text-[#52666a]">Configurar login no Discord</summary>
              <p className="mt-2 leading-5 text-[#728083]">Cadastre este endereço em OAuth2 → Redirects no Developer Portal da aplicação Kon:</p>
              <code className="mt-2 block break-all rounded-lg bg-[#f0eee6] p-2 text-[10px] text-[#40585b]" data-testid="text-redirect-discord">{status.oauthRedirectUri}</code>
            </details>}
            {healthLabel && <span className="sr-only" data-testid="status-api">{healthLabel}</span>}
          </div>
        </div>
      </section>
    </div>
  </div>;
}

function ServerSelection({ guilds, onChoose }: { guilds: KonGuild[]; onChoose: (guild: KonGuild) => void }) {
  const manageable = useMemo(() => guilds.filter((guild) => guild.canManage), [guilds]);
  const unavailable = useMemo(() => guilds.filter((guild) => !guild.canManage), [guilds]);
  return <div className="page-enter">
    <div className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-end">
      <div><div className="subtle-label">Comece por um servidor</div><h1 className="mt-2 font-serif text-[2.65rem] leading-tight tracking-[-.05em]">Onde vamos cuidar hoje?</h1><p className="mt-2 max-w-xl text-sm leading-6 text-[#718083]">Escolha uma comunidade para ver seu estado de segurança e configurar as regras de moderação.</p></div>
      <div className="rounded-xl border border-[#e2ded3] bg-[#fbfaf6] px-4 py-3 text-xs text-[#758184]"><span className="font-semibold text-[#3b5d4d]">{manageable.length}</span> servidor{manageable.length === 1 ? '' : 'es'} disponível{manageable.length === 1 ? '' : 'is'}</div>
    </div>
    {manageable.length > 0 ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {manageable.map((guild, index) => <button key={guild.id} onClick={() => onChoose(guild)} data-testid={`card-servidor-${guild.id}`} className="group panel flex min-h-[130px] items-center gap-4 p-5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-[#b5cabc] hover:shadow-[0_12px_30px_rgba(49,79,65,.08)]" style={{ animationDelay: `${index * 45}ms` }}>
        <ServerMark name={guild.name} image={guild.iconUrl} />
        <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{guild.name}</span><span className="mt-1 block text-xs text-[#778487]">{guild.botInGuild ? 'Kon pronto para acompanhar' : 'Bot ainda não adicionado'}</span></span>
        <span className="grid h-9 w-9 place-items-center rounded-full bg-[#edf0e9] text-[#4a715c] transition group-hover:bg-[#315d50] group-hover:text-white"><ArrowRight size={16} /></span>
      </button>)}
    </div> : <EmptyPanel icon={<UsersRound size={22} />} title="Nenhum servidor disponível" detail="Sua conta Discord não tem servidores com permissão de gerenciamento para mostrar aqui." />}
    {unavailable.length > 0 && <details className="mt-7 rounded-xl border border-[#e4e0d5] bg-[#f3f1e9] p-4">
      <summary className="cursor-pointer text-sm font-semibold text-[#52666a]" data-testid="summary-servidores-sem-permissao">Servidores sem permissão ({unavailable.length})</summary>
      <p className="mt-2 text-xs leading-5 text-[#7b8583]">Você pode pedir a um administrador que conceda acesso de gerenciamento à sua conta.</p>
      <div className="mt-3 flex flex-wrap gap-2">{unavailable.map((guild) => <span key={guild.id} className="rounded-full border border-[#dedbd0] bg-[#f8f6ef] px-3 py-1.5 text-xs text-[#687679]" data-testid={`text-servidor-sem-permissao-${guild.id}`}>{guild.name}</span>)}</div>
    </details>}
  </div>;
}

function OverviewPage({ guild, overview, status, statusError, onRetry }: {
  guild: KonGuild; overview: { data?: { guildName: string; botOnline: boolean; botInGuild: boolean; incidentsToday: number; activeWarnings: number; highRiskToday: number; enabledRuleCount: number; logChannelId: string | null; lastActivityAt: string | null; latestIncidents: KonIncident[] }; isLoading: boolean; isError: boolean };
  status?: { botName: string | null; botOnline: boolean; messageContentIntentRequired: boolean; inviteUrl: string | null; setupMessage: string | null } | null; statusError: boolean; onRetry: () => void;
}) {
  if (!guild.botInGuild) return <DisconnectedBot guild={guild} status={status} />;
  if (overview.isLoading) return <OverviewSkeleton />;
  if (overview.isError || !overview.data) return <InlineError title="Visão geral indisponível" detail="Não foi possível carregar os dados deste servidor agora." retry={onRetry} />;
  const data = overview.data;
  return <div className="page-enter">
    <div className="mb-8 flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
      <div><div className="flex items-center gap-2 subtle-label">Visão geral <span className="text-[#c2bfb2]">/</span> {data.guildName}</div><h1 className="mt-2 font-serif text-[2.65rem] leading-tight tracking-[-.05em]">A segurança, em perspectiva.</h1><p className="mt-2 text-sm text-[#718083]">Um retrato das ações e regras ativas da comunidade.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold ${data.botOnline ? 'bg-[#e4eee5] text-[#426d57]' : 'bg-[#f5e9d6] text-[#8b6734]'}`} data-testid="status-kon-online"><span className={`h-1.5 w-1.5 rounded-full ${data.botOnline ? 'bg-[#5b9976]' : 'bg-[#b8874a]'}`} />{data.botOnline ? 'Kon online' : 'Kon sem conexão'}</span>
        <Link href="/settings" className="btn-secondary" data-testid="link-ajustar-regras"><Settings2 size={15} /> Ajustar regras</Link>
      </div>
    </div>
    {!data.botOnline && <div className="mb-5 flex gap-3 rounded-xl border border-[#ead6b7] bg-[#f8f0e2] p-4 text-sm text-[#7d6037]" data-testid="status-bot-desconectado"><WifiOff size={18} className="mt-0.5 shrink-0" /><span><strong>O bot não está respondendo.</strong> Os dados exibidos podem estar desatualizados. Verifique a conexão do Kon no Discord.</span></div>}
    {statusError && <div className="mb-5 rounded-xl border border-[#e7d9c9] bg-[#f8f0e7] p-3 text-xs text-[#886a49]" data-testid="status-api-kon">Não foi possível confirmar o estado global do bot.</div>}
    {status?.messageContentIntentRequired && <div className="mb-5 flex items-start gap-3 rounded-xl border border-[#e5ddc7] bg-[#f5f0df] p-4 text-xs leading-5 text-[#786945]" data-testid="status-intent-config">A intenção de conteúdo de mensagens precisa estar habilitada para algumas regras funcionarem.</div>}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric icon={<Activity size={17} />} label="Ações hoje" value={data.incidentsToday} tone="green" note="registros de moderação" />
      <Metric icon={<MessageSquareText size={17} />} label="Avisos ativos" value={data.activeWarnings} tone="sand" note="no momento" />
      <Metric icon={<ShieldAlert size={17} />} label="Sinalizações de alto risco" value={data.highRiskToday} tone="rose" note="hoje · requerem contexto" />
      <Metric icon={<SlidersHorizontal size={17} />} label="Regras habilitadas" value={data.enabledRuleCount} tone="blue" note="neste servidor" />
    </section>
    <div className="mt-5 grid gap-5 xl:grid-cols-[1.35fr_.65fr]">
      <section className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#e8e4da] px-5 py-4 sm:px-6">
          <div><div className="subtle-label">Atividade recente</div><h2 className="mt-1 text-lg font-semibold">Últimas ações</h2></div>
          <Link href="/incidents" className="flex items-center gap-1 text-xs font-semibold text-[#416c58] hover:text-[#274c40]" data-testid="link-ver-incidentes">Ver histórico <ArrowRight size={14} /></Link>
        </div>
        {data.latestIncidents?.length ? <div className="divide-y divide-[#eeece4]">{data.latestIncidents.slice(0, 5).map((item) => <IncidentRow key={item.id} incident={item} compact />)}</div> :
          <div className="px-6 py-12"><EmptyPanel icon={<Activity size={20} />} title="Sem ações recentes" detail="Quando uma regra registrar uma ação, ela aparecerá neste espaço." /></div>}
      </section>
      <aside className="space-y-5">
        <section className="panel p-5 sm:p-6">
          <div className="flex items-center gap-2 subtle-label"><Radio size={14} /> Estado da proteção</div>
          <h2 className="mt-2 font-serif text-[1.6rem] tracking-[-.03em]">{data.enabledRuleCount > 0 ? 'Regras em acompanhamento' : 'Aguardando configuração'}</h2>
          <p className="mt-2 text-sm leading-6 text-[#718083]">As sinalizações ajudam sua equipe a revisar situações. Nenhum alerta confirma, por si só, fraude ou conta comprometida.</p>
          <div className="mt-5 flex items-center justify-between border-t border-[#e8e4da] pt-4 text-xs">
            <span className="text-[#758184]">Canal de registros</span><span className="max-w-[130px] truncate font-medium text-[#40585b]">{data.logChannelId ? `ID ${data.logChannelId}` : 'Não definido'}</span>
          </div>
          <div className="mt-3 flex items-center justify-between text-xs">
            <span className="text-[#758184]">Última atividade</span><span className="font-medium text-[#40585b]">{data.lastActivityAt ? formatDate(data.lastActivityAt) : 'Ainda não registrada'}</span>
          </div>
        </section>
        <section className="rounded-2xl bg-[#e5ede4] p-5 sm:p-6">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.13em] text-[#577666]"><Sparkles size={15} /> Um lembrete importante</div>
          <p className="mt-3 font-serif text-[1.35rem] leading-snug text-[#29463d]">Automação apoia a moderação. Pessoas avaliam o contexto.</p>
          <Link href="/settings" className="mt-4 inline-flex items-center gap-2 text-xs font-bold text-[#3c6651]" data-testid="link-revisar-configuracoes">Revisar configurações <ArrowRight size={14} /></Link>
        </section>
      </aside>
    </div>
  </div>;
}

function Metric({ icon, label, value, note, tone }: { icon: ReactNode; label: string; value: number; note: string; tone: string }) {
  const tones: Record<string, string> = { green: 'bg-[#e3eee5] text-[#4d795d]', sand: 'bg-[#f3ead9] text-[#94713d]', rose: 'bg-[#f3e5df] text-[#a36858]', blue: 'bg-[#e3ecec] text-[#55787a]' };
  return <div className="panel p-5">
    <div className="flex items-center justify-between"><span className="subtle-label">{label}</span><span className={`grid h-8 w-8 place-items-center rounded-[10px] ${tones[tone]}`}>{icon}</span></div>
    <div className="mt-4 stat-number text-[2.8rem] leading-none">{value}</div><div className="mt-2 text-xs text-[#7a8585]">{note}</div>
  </div>;
}

function OverviewSkeleton() {
  return <div data-testid="status-carregando-visao"><div className="skeleton h-4 w-44" /><div className="mt-3 skeleton h-10 w-[420px] max-w-full" /><div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[1, 2, 3, 4].map((item) => <div key={item} className="skeleton h-32" />)}</div><div className="mt-5 skeleton h-72" /></div>;
}

function DisconnectedBot({ guild, status }: { guild: KonGuild; status?: { botName: string | null; inviteUrl?: string | null; setupMessage: string | null } | null }) {
  return <div className="page-enter max-w-3xl">
    <div className="subtle-label">Conexão necessária</div><h1 className="mt-2 font-serif text-[2.65rem] tracking-[-.05em]">O Kon ainda não está aqui.</h1>
    <p className="mt-2 text-sm leading-6 text-[#718083]">Para acompanhar as regras de <strong className="text-[#42585b]">{guild.name}</strong>, primeiro adicione o bot ao servidor.</p>
    <div className="panel mt-7 p-6 sm:p-8">
      <span className="grid h-12 w-12 place-items-center rounded-[15px] bg-[#e3eee5] text-[#4d795d]"><Bot size={23} /></span>
      <h2 className="mt-5 font-serif text-2xl">{status?.botName ?? 'Kon'} no seu servidor</h2>
      <p className="mt-2 max-w-xl text-sm leading-6 text-[#718083]">{status?.setupMessage ?? 'Adicione o Kon com as permissões necessárias para registrar ações de moderação e consultar canais.'}</p>
      {status?.inviteUrl ? <a href={status.inviteUrl} target="_blank" rel="noreferrer" className="btn-primary mt-6" data-testid="link-adicionar-kon">Adicionar Kon ao servidor <ExternalLink size={15} /></a> :
        <div className="mt-6 rounded-lg bg-[#f3f1e9] p-3 text-xs text-[#758184]" data-testid="status-link-convite-ausente">O link para adicionar o bot não está disponível no momento. Tente novamente mais tarde.</div>}
    </div>
    <div className="mt-4 flex gap-3 rounded-xl border border-[#e6ddc8] bg-[#f5f0e2] p-4 text-xs leading-5 text-[#806d48]"><CircleHelp size={16} className="mt-0.5 shrink-0" />Você precisa ter permissão para gerenciar este servidor no Discord.</div>
  </div>;
}

function AccessDenied({ guild }: { guild: KonGuild }) {
  return <div className="page-enter max-w-2xl">
    <div className="subtle-label">Permissão necessária</div><h1 className="mt-2 font-serif text-[2.65rem] tracking-[-.05em]">Este espaço não está liberado.</h1>
    <div className="panel mt-6 flex items-start gap-4 p-6">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-[#f3ead9] text-[#8d7042]"><KeyRound size={20} /></span>
      <div><h2 className="font-semibold">{guild.name}</h2><p className="mt-2 text-sm leading-6 text-[#718083]">Sua conta Discord não tem permissão para gerenciar este servidor. Peça a um administrador que conceda acesso antes de abrir as configurações ou os registros.</p></div>
    </div>
  </div>;
}

function SettingsPage({ guild, config, isLoading, error, channels, channelsError, onRetry, onRetryChannels, guildId }: {
  guild: KonGuild; config?: KonSecurityConfig; isLoading: boolean; error: boolean; channels: KonChannel[]; channelsError: boolean;
  onRetry: () => void; onRetryChannels: () => void; guildId: string;
}) {
  const [draft, setDraft] = useState<KonSecurityConfig | null>(null);
  const [saved, setSaved] = useState(false);
  const queryCache = useQueryClient();
  const saveMutation = useUpdateKonGuildConfig({
    mutation: {
      onSuccess: async (updated) => {
        setDraft(updated);
        setSaved(true);
        await Promise.all([
          queryCache.invalidateQueries({ queryKey: getGetKonGuildConfigQueryKey(guildId) }),
          queryCache.invalidateQueries({ queryKey: getGetKonGuildOverviewQueryKey(guildId) }),
          queryCache.invalidateQueries({ queryKey: getGetKonGuildChannelsQueryKey(guildId) }),
          queryCache.invalidateQueries({ queryKey: getGetKonGuildIncidentsQueryKey(guildId) }),
        ]);
      },
    },
  });
  useEffect(() => { if (config) { setDraft(config); setSaved(false); } }, [config]);
  const update = <K extends keyof KonSecurityConfig>(key: K, value: KonSecurityConfig[K]) => {
    setDraft((current) => current ? { ...current, [key]: value } : current);
    setSaved(false);
  };
  const updateNested = (path: 'links' | 'scams' | 'progression', key: string, value: unknown) => {
    setDraft((current) => current ? { ...current, [path]: { ...current[path], [key]: value } } : current);
    setSaved(false);
  };
  if (isLoading) return <SettingsSkeleton />;
  if (error || !draft) return <InlineError title="Configurações indisponíveis" detail="Não foi possível carregar as regras deste servidor." retry={onRetry} />;
  const toggle = (label: string, checked: boolean, onChange: (value: boolean) => void, testId: string, description?: string) =>
    <div className="flex items-start justify-between gap-4"><div><div className="text-sm font-semibold">{label}</div>{description && <div className="mt-1 text-xs leading-5 text-[#788385]">{description}</div>}</div><input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(event) => onChange(event.target.checked)} className="toggle" data-testid={testId} /></div>;
  const save = () => saveMutation.mutate({ guildId, data: draft });
  const parseIds = (value: string) => value.split(/[\n,]+/).map((item) => item.trim()).filter(Boolean);
  const inputIds = (items: string[]) => items.join(', ');
  return <div className="page-enter">
    <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><div className="subtle-label">Regras do servidor</div><h1 className="mt-2 font-serif text-[2.65rem] leading-tight tracking-[-.05em]">Configurações de segurança</h1><p className="mt-2 text-sm text-[#718083]">{guild.name} · alterações valem somente para este servidor.</p></div>
      <button onClick={save} disabled={saveMutation.isPending} className="btn-primary min-w-[158px]" data-testid="button-salvar-configuracoes">
        {saveMutation.isPending ? <RefreshCw size={16} className="animate-spin" /> : saved ? <Check size={16} /> : <ShieldCheck size={16} />}
        {saveMutation.isPending ? 'Salvando…' : saved ? 'Alterações salvas' : 'Salvar alterações'}
      </button>
    </div>
    {saveMutation.isError && <div className="mb-5 flex items-center gap-2 rounded-xl border border-[#e5c9c1] bg-[#f7e9e4] p-3 text-sm text-[#9b5148]" role="alert" data-testid="status-erro-salvamento"><AlertCircle size={16} />Não foi possível salvar. Confira sua conexão e tente novamente.</div>}
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_310px]">
      <div className="space-y-5">
        <section className="panel p-5 sm:p-7">
          <div className="mb-6 flex items-start gap-3"><span className="grid h-10 w-10 place-items-center rounded-[12px] bg-[#e3eee5] text-[#4d795d]"><ShieldCheck size={19} /></span><div><div className="subtle-label">Modo de proteção</div><h2 className="mt-1 text-lg font-semibold">Controles gerais</h2></div></div>
          <div className="divide-y divide-[#eeece4]">
            <div className="py-4">{toggle('Moderação ativa', draft.enabled, (value) => update('enabled', value), 'switch-moderacao-ativa', 'Quando desativada, as regras deste servidor deixam de gerar ações automáticas.')}</div>
            <div className="py-4">{toggle('Incluir conteúdo relevante nos registros', draft.includeRelevantContentInLogs, (value) => update('includeRelevantContentInLogs', value), 'switch-conteudo-registros', 'Pode incluir trechos necessários para revisar uma ação. Limite o acesso ao canal de registros.')}</div>
            <div className="grid gap-4 pt-5 sm:grid-cols-2">
              <label className="text-sm font-semibold">Canal de registros
                <select className="field mt-2 text-sm font-normal" value={draft.logChannelId ?? ''} onChange={(event) => update('logChannelId', event.target.value || null)} data-testid="select-canal-registros">
                  <option value="">Não definido</option>{channels.map((channel) => <option key={channel.id} value={channel.id} disabled={!channel.canSendLogs || !channel.isPrivate}>#{channel.name}{!channel.isPrivate ? ' · torne privado' : !channel.canSendLogs ? ' · sem permissão de envio' : ''}</option>)}
                </select>
                {channelsError && <button className="mt-2 text-xs font-semibold text-[#416c58] underline" onClick={onRetryChannels} data-testid="button-recarregar-canais">Não foi possível listar os canais. Tentar novamente</button>}
                {!channelsError && channels.length === 0 && <div className="mt-2 text-[11px] text-[#87908e]">Nenhum canal de texto disponível para o bot.</div>}
                {!channelsError && channels.length > 0 && !channels.some((channel) => channel.isPrivate && channel.canSendLogs) && <div className="mt-2 text-[11px] text-[#87908e]">Crie um canal privado para os registros e conceda ao Kon acesso para enviar mensagens.</div>}
              </label>
              <label className="text-sm font-semibold">Canais isentos
                <select multiple className="field mt-2 min-h-[105px] text-sm font-normal" value={draft.exemptChannelIds} onChange={(event) => update('exemptChannelIds', Array.from(event.target.selectedOptions).map((option) => option.value))} data-testid="select-canais-isentos">
                  {channels.map((channel) => <option key={channel.id} value={channel.id}>#{channel.name}</option>)}
                </select><span className="mt-1 block text-[11px] font-normal text-[#87908e]">Use Ctrl ou Command para selecionar mais de um.</span>
              </label>
            </div>
            <div className="pt-5"><label className="text-sm font-semibold">IDs de cargos moderadores
              <input className="field mt-2 text-sm font-normal" value={inputIds(draft.moderatorRoleIds)} onChange={(event) => update('moderatorRoleIds', parseIds(event.target.value))} placeholder="Separe os IDs por vírgula" data-testid="input-cargos-moderadores" />
              <span className="mt-1 block text-[11px] font-normal text-[#87908e]">Cargos configurados não são afetados pelas regras automáticas.</span>
            </label></div>
          </div>
        </section>
        <section className="panel p-5 sm:p-7">
          <div className="mb-6 flex items-start gap-3"><span className="grid h-10 w-10 place-items-center rounded-[12px] bg-[#f2eadb] text-[#94713d]"><Link2 size={19} /></span><div><div className="subtle-label">Links e domínios</div><h2 className="mt-1 text-lg font-semibold">Revisão de links</h2></div></div>
          <div className="divide-y divide-[#eeece4]">
            <div className="pb-4">{toggle('Acompanhar links', draft.links.enabled, (value) => updateNested('links', 'enabled', value), 'switch-links-ativos', 'Links podem ser sinalizados para análise da equipe.')}</div>
            <div className="grid gap-4 pt-5 sm:grid-cols-2">
              <label className="text-sm font-semibold">Domínios confiáveis
                <textarea className="field mt-2 min-h-[104px] resize-y text-sm font-normal" value={draft.links.trustedDomains.join('\n')} onChange={(event) => updateNested('links', 'trustedDomains', parseIds(event.target.value))} placeholder={'comunidade.org\nexemplo.com.br'} data-testid="textarea-dominios-confiaveis" />
                <span className="mt-1 block text-[11px] font-normal text-[#87908e]">Um domínio por linha. A lista é específica deste servidor.</span>
              </label>
              <label className="text-sm font-semibold">IDs de cargos autorizados
                <textarea className="field mt-2 min-h-[104px] resize-y text-sm font-normal" value={draft.links.authorizedRoleIds.join(', ')} onChange={(event) => updateNested('links', 'authorizedRoleIds', parseIds(event.target.value))} placeholder="Separe os IDs por vírgula" data-testid="textarea-cargos-links" />
                <span className="mt-1 block text-[11px] font-normal text-[#87908e]">Links enviados por estes cargos seguem a configuração do servidor.</span>
              </label>
            </div>
          </div>
        </section>
        <section className="panel p-5 sm:p-7">
          <div className="mb-6 flex items-start gap-3"><span className="grid h-10 w-10 place-items-center rounded-[12px] bg-[#f1e5df] text-[#9c6756]"><ShieldAlert size={19} /></span><div><div className="subtle-label">Sinais de risco</div><h2 className="mt-1 text-lg font-semibold">Regras de golpes</h2></div></div>
          <div className="divide-y divide-[#eeece4]">
            <div className="pb-4">{toggle('Ativar regras de risco', draft.scams.enabled, (value) => updateNested('scams', 'enabled', value), 'switch-regras-risco', 'Sinais são indicativos e não confirmam que uma mensagem ou conta seja maliciosa.')}</div>
            <div className="grid gap-4 pt-5 sm:grid-cols-3">
              <SelectField label="Risco baixo" value={draft.scams.lowRiskAction} onChange={(value) => updateNested('scams', 'lowRiskAction', value)} testId="select-acao-risco-baixo" options={[['monitor', 'Apenas acompanhar'], ['log', 'Registrar']]}/>
              <SelectField label="Risco médio" value={draft.scams.mediumRiskAction} onChange={(value) => updateNested('scams', 'mediumRiskAction', value)} testId="select-acao-risco-medio" options={[['monitor', 'Apenas acompanhar'], ['delete_warn', 'Remover e avisar'], ['delete_timeout', 'Remover e silenciar']]}/>
              <SelectField label="Risco alto" value={draft.scams.highRiskAction} onChange={(value) => updateNested('scams', 'highRiskAction', value)} testId="select-acao-risco-alto" options={[['delete_warn', 'Remover e avisar'], ['delete_timeout', 'Remover e silenciar']]}/>
            </div>
            <div className="grid gap-4 pt-5 sm:grid-cols-2">
              <NumberField label="Silenciamento para risco médio (minutos)" value={draft.scams.mediumTimeoutMinutes} onChange={(value) => updateNested('scams', 'mediumTimeoutMinutes', value)} testId="input-tempo-risco-medio" min={1} max={10080} />
              <NumberField label="Silenciamento para risco alto (minutos)" value={draft.scams.highTimeoutMinutes} onChange={(value) => updateNested('scams', 'highTimeoutMinutes', value)} testId="input-tempo-risco-alto" min={1} max={10080} />
            </div>
          </div>
        </section>
        <section className="panel p-5 sm:p-7">
          <div className="mb-6 flex items-start gap-3"><span className="grid h-10 w-10 place-items-center rounded-[12px] bg-[#e5ebed] text-[#597b7e]"><MessageSquareText size={19} /></span><div><div className="subtle-label">Mensagens</div><h2 className="mt-1 text-lg font-semibold">Filtro de conteúdo</h2></div></div>
          <div className="space-y-5">
            {toggle('Filtrar palavras configuradas', draft.wordFilterEnabled, (value) => update('wordFilterEnabled', value), 'switch-filtro-palavras')}
            <label className="block text-sm font-semibold">Palavras bloqueadas
              <textarea className="field mt-2 min-h-[120px] resize-y text-sm font-normal" value={draft.blockedWords.join('\n')} onChange={(event) => update('blockedWords', parseIds(event.target.value))} placeholder="Uma palavra por linha" data-testid="textarea-palavras-bloqueadas" />
              <span className="mt-1 block text-[11px] font-normal text-[#87908e]">Evite adicionar informações pessoais ou termos sem relação com as regras da comunidade.</span>
            </label>
            <div className="border-t border-[#eeece4] pt-5">
              {toggle('Limitar emojis por mensagem', draft.emojiLimitEnabled, (value) => update('emojiLimitEnabled', value), 'switch-limite-emojis')}
              {draft.emojiLimitEnabled && <div className="mt-4 max-w-[220px]"><NumberField label="Quantidade máxima" value={draft.maxEmojis} onChange={(value) => update('maxEmojis', value)} testId="input-maximo-emojis" min={0} max={50} /></div>}
            </div>
          </div>
        </section>
        <section className="panel p-5 sm:p-7">
          <div className="mb-6 flex items-start gap-3"><span className="grid h-10 w-10 place-items-center rounded-[12px] bg-[#eee8db] text-[#88744e]"><Clock3 size={19} /></span><div><div className="subtle-label">Progressão de medidas</div><h2 className="mt-1 text-lg font-semibold">Avisos e silenciamentos</h2></div></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <NumberField label="Expiração de avisos (dias)" value={draft.progression.warningExpirationDays} onChange={(value) => updateNested('progression', 'warningExpirationDays', value)} testId="input-expiracao-avisos" min={1} max={365} />
            <label className="text-sm font-semibold">Escalonamento de silenciamentos (minutos)
              <input className="field mt-2 text-sm font-normal" value={draft.progression.timeoutMinutes.join(', ')} onChange={(event) => updateNested('progression', 'timeoutMinutes', parseIds(event.target.value).map(Number).filter((value) => Number.isFinite(value) && value >= 0 && value <= 10080))} placeholder="0, 10, 30, 60" data-testid="input-escala-silenciamentos" />
              <span className="mt-1 block text-[11px] font-normal text-[#87908e]">De 1 a 6 durações; 0 significa sem timeout naquela etapa.</span>
            </label>
          </div>
        </section>
      </div>
      <aside className="space-y-4 xl:sticky xl:top-6 xl:self-start">
        <section className="rounded-2xl bg-[#24383d] p-5 text-[#f0eee3]">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.14em] text-[#a9c2b2]"><Fingerprint size={15} /> Escopo da configuração</div>
          <h2 className="mt-4 font-serif text-2xl">{guild.name}</h2>
          <p className="mt-2 text-sm leading-6 text-[#c0ccc5]">Cada ajuste salvo afeta somente este servidor. Revise as permissões do canal de registros.</p>
          <div className="mt-5 flex items-center gap-2 border-t border-white/15 pt-4 text-xs text-[#c0ccc5]"><Shield size={14} /> Alterações persistem após salvar</div>
        </section>
        <section className="panel p-5">
          <div className="subtle-label">Privacidade</div><p className="mt-2 text-sm leading-6 text-[#68787a]">Exiba somente o contexto necessário para a equipe revisar uma ação. Restringir o canal de registros reduz exposição.</p>
        </section>
        <button onClick={save} disabled={saveMutation.isPending} className="btn-secondary w-full" data-testid="button-salvar-configuracoes-lateral">{saveMutation.isPending ? 'Salvando…' : 'Salvar configurações'}</button>
      </aside>
    </div>
  </div>;
}

function SelectField({ label, value, onChange, testId, options }: { label: string; value: string; onChange: (value: string) => void; testId: string; options: [string, string][] }) {
  return <label className="text-sm font-semibold">{label}<select className="field mt-2 text-sm font-normal" value={value} onChange={(event) => onChange(event.target.value)} data-testid={testId}>{options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}</select></label>;
}

function NumberField({ label, value, onChange, testId, min, max }: { label: string; value: number; onChange: (value: number) => void; testId: string; min: number; max: number }) {
  return <label className="text-sm font-semibold">{label}<input className="field mt-2 text-sm font-normal" type="number" min={min} max={max} value={value} onChange={(event) => onChange(Math.min(max, Math.max(min, Number(event.target.value))))} data-testid={testId} /></label>;
}

function SettingsSkeleton() {
  return <div data-testid="status-carregando-configuracoes"><div className="skeleton h-4 w-36" /><div className="mt-3 skeleton h-10 w-96 max-w-full" /><div className="mt-7 grid gap-5 xl:grid-cols-[1fr_310px]"><div className="space-y-5"><div className="skeleton h-72" /><div className="skeleton h-56" /><div className="skeleton h-56" /></div><div className="skeleton h-64" /></div></div>;
}

function IncidentsPage({ incidents, isLoading, isError, onRetry }: { incidents?: KonIncident[]; isLoading: boolean; isError: boolean; onRetry: () => void }) {
  const [filter, setFilter] = useState('todos');
  if (isLoading) return <IncidentsSkeleton />;
  if (isError) return <InlineError title="Histórico indisponível" detail="Não foi possível carregar os registros deste servidor." retry={onRetry} />;
  const list = incidents ?? [];
  const filtered = filter === 'todos' ? list : list.filter((incident) => incident.severity === filter);
  const filters: [string, string][] = [['todos', 'Todos'], ['high', 'Alto risco'], ['medium', 'Risco médio'], ['low', 'Risco baixo'], ['manual', 'Manual']];
  return <div className="page-enter">
    <div className="mb-7 flex flex-col justify-between gap-4 md:flex-row md:items-end">
      <div><div className="subtle-label">Auditoria e contexto</div><h1 className="mt-2 font-serif text-[2.65rem] leading-tight tracking-[-.05em]">Histórico de incidentes</h1><p className="mt-2 max-w-xl text-sm leading-6 text-[#718083]">Ações recentes registradas pelo Kon. Resumos ocultam identificadores pessoais e trechos de mensagem.</p></div>
      <span className="rounded-full border border-[#e0ddd2] bg-[#fbfaf6] px-3 py-2 text-xs font-semibold text-[#68787a]" data-testid="status-total-incidentes">{list.length} registro{list.length === 1 ? '' : 's'}</span>
    </div>
    <div className="panel mb-4 flex flex-wrap items-center gap-2 p-3" role="group" aria-label="Filtrar incidentes">
      <span className="mr-1 px-2 subtle-label">Filtrar</span>{filters.map(([value, text]) => <button key={value} onClick={() => setFilter(value)} className={`rounded-full px-3 py-2 text-xs font-semibold transition ${filter === value ? 'bg-[#315d50] text-[#fbfaf6]' : 'bg-[#f1efe7] text-[#657477] hover:bg-[#e8e6dd]'}`} data-testid={`filter-incidentes-${value}`}>{text}</button>)}
    </div>
    {filtered.length ? <section className="panel overflow-hidden">
      <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(100px,.7fr)_minmax(110px,.7fr)_minmax(140px,.7fr)] gap-4 border-b border-[#e8e4da] bg-[#f5f3ec] px-6 py-3 subtle-label md:grid"><span>Resumo para revisão</span><span>Regra</span><span>Nível de atenção</span><span>Registrado em</span></div>
      <div className="divide-y divide-[#eeece4]">{filtered.map((incident) => <IncidentRow key={incident.id} incident={incident} />)}</div>
    </section> : <EmptyPanel icon={<FileClock size={22} />} title={list.length ? 'Nenhum registro neste filtro' : 'Nenhum incidente registrado'} detail={list.length ? 'Escolha outro nível de atenção para consultar os registros.' : 'As ações de moderação aparecerão aqui quando forem registradas.'} />}
    <div className="mt-5 flex gap-3 rounded-xl border border-[#e4e0d5] bg-[#f0eee6] p-4 text-xs leading-5 text-[#718083]" data-testid="status-privacidade-incidentes"><Fingerprint size={16} className="mt-0.5 shrink-0 text-[#5d806d]" /><span>Este histórico não exibe IDs de usuários nem trechos de conteúdo. Use o Discord e o canal de registros autorizado para uma análise com contexto, seguindo as regras da comunidade.</span></div>
  </div>;
}

function IncidentRow({ incident, compact = false }: { incident: KonIncident; compact?: boolean }) {
  const severity: Record<string, { label: string; className: string }> = {
    low: { label: 'Baixo', className: 'bg-[#e8eee5] text-[#58775e]' },
    medium: { label: 'Médio', className: 'bg-[#f4ebd8] text-[#8b7041]' },
    high: { label: 'Alto', className: 'bg-[#f2e4df] text-[#9b5d50]' },
    manual: { label: 'Manual', className: 'bg-[#e5e9eb] text-[#5e7376]' },
  };
  const level = severity[incident.severity] ?? severity.manual;
  return <article className={`grid gap-3 px-5 py-4 sm:px-6 ${compact ? '' : 'md:grid-cols-[minmax(0,1.6fr)_minmax(100px,.7fr)_minmax(110px,.7fr)_minmax(140px,.7fr)] md:items-center'}`} data-testid={`row-incidente-${incident.id}`}>
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold text-[#30464a]">{actionLabel(incident.action)}</span><span className={`rounded-full px-2 py-1 text-[10px] font-bold md:hidden ${level.className}`}>{level.label}</span></div>
      <p className="mt-1 line-clamp-2 text-xs leading-5 text-[#788385]" data-testid={`text-resumo-incidente-${incident.id}`}>{incident.summary || 'Ação registrada para revisão da equipe.'}</p>
      {!compact && <div className="mt-2 text-[10px] text-[#9a9f99]">Usuário e conteúdo omitidos neste resumo</div>}
    </div>
    <div className="flex items-center justify-between gap-3 text-xs text-[#657477] md:block"><span className="md:hidden subtle-label">Regra</span><span className="truncate">{ruleLabel(incident.rule)}</span></div>
    <div className="hidden md:block"><span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${level.className}`} data-testid={`status-severidade-${incident.id}`}>{level.label}</span></div>
    <div className="flex items-center justify-between gap-3 text-xs text-[#7a8585] md:block"><span className="md:hidden subtle-label">Registrado</span><span>{formatDate(incident.createdAt)}</span></div>
  </article>;
}

function actionLabel(action: string) {
  const labels: Record<string, string> = { monitor: 'Sinalização para revisão', log: 'Registro criado', delete_warn: 'Mensagem removida e aviso', delete_timeout: 'Mensagem removida e silenciamento', warn: 'Aviso aplicado', timeout: 'Silenciamento aplicado', delete: 'Mensagem removida' };
  return labels[action] ?? 'Ação de moderação';
}
function ruleLabel(rule: string) {
  const labels: Record<string, string> = { links: 'Links', scams: 'Sinais de risco', blocked_words: 'Palavras configuradas', emoji_limit: 'Limite de emojis', progression: 'Progressão', manual: 'Ação manual' };
  return labels[rule] ?? 'Regra do servidor';
}
function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Data indisponível';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
function IncidentsSkeleton() {
  return <div data-testid="status-carregando-incidentes"><div className="skeleton h-4 w-40" /><div className="mt-3 skeleton h-10 w-96 max-w-full" /><div className="mt-7 skeleton h-12 w-full" /><div className="mt-3 space-y-1 rounded-2xl border border-[#e4e0d5] bg-[#fbfaf6] p-5">{[1, 2, 3, 4, 5].map((item) => <div key={item} className="skeleton h-[70px]" />)}</div></div>;
}

function EmptyPanel({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return <div className="flex min-h-[180px] flex-col items-center justify-center px-5 py-7 text-center" data-testid="state-vazio">
    <span className="grid h-11 w-11 place-items-center rounded-[14px] bg-[#edf0e9] text-[#5d806d]">{icon}</span>
    <h3 className="mt-3 text-sm font-semibold">{title}</h3><p className="mt-1 max-w-sm text-xs leading-5 text-[#788385]">{detail}</p>
  </div>;
}
function InlineError({ title, detail, retry }: { title: string; detail: string; retry: () => void }) {
  return <div className="panel flex flex-col items-center p-8 text-center" role="alert" data-testid="state-erro">
    <span className="grid h-11 w-11 place-items-center rounded-full bg-[#f5e9d6] text-[#986d34]"><AlertCircle size={20} /></span><h2 className="mt-4 font-serif text-xl">{title}</h2><p className="mt-2 text-sm text-[#718083]">{detail}</p>
    <button className="btn-secondary mt-5" onClick={retry} data-testid="button-recarregar"><RefreshCw size={15} /> Tentar novamente</button>
  </div>;
}
function NotFound() {
  return <div className="panel mx-auto max-w-lg p-10 text-center page-enter"><span className="mono text-xs text-[#7b8583]">404 · ROTA NÃO ENCONTRADA</span><h1 className="mt-3 font-serif text-3xl">Este caminho não existe.</h1><Link href="/" className="btn-primary mt-6" data-testid="link-voltar-inicio">Voltar para o início <ArrowRight size={15} /></Link></div>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <RoutedErrorBoundary><AppContent /></RoutedErrorBoundary>
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
