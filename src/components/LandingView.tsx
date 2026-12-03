import React from 'react';
import {
  ArrowRight,
  Bell,
  Clock,
  Layers,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
} from 'lucide-react';

interface LandingViewProps {
  onSignIn: () => void;
  signingIn: boolean;
  authError: string | null;
}

const ESUT_PREVIEW_DESKS = [
  {
    name: 'ICT Centre',
    prefix: 'ICT',
    location: 'ICT Complex, Ground Floor',
    avgMin: 6,
    description: 'Portal password resets, student email provisioning, CBT & biometric clearance.',
  },
  {
    name: 'Student Affairs',
    prefix: 'SAO',
    location: 'Senate Building, Wing B',
    avgMin: 9,
    description: 'Hostel allocation, SUG verification, NYSC mobilization & ID card issuance.',
  },
  {
    name: 'Registry',
    prefix: 'REG',
    location: 'Central Registry Block',
    avgMin: 12,
    description: 'Academic transcripts, admission verification, and certificate collection.',
  },
  {
    name: 'School Clinic',
    prefix: 'CLN',
    location: 'University Medical Centre',
    avgMin: 11,
    description: 'Medical registration, health screening, and outpatient triage routing.',
  },
  {
    name: 'Faculty Administration',
    prefix: 'FAC',
    location: 'Faculty of Engineering & Sciences',
    avgMin: 8,
    description: 'Course registration sign-offs, faculty clearance, and exam dockets.',
  },
];

export function LandingView({ onSignIn, signingIn, authError }: LandingViewProps) {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#101B32]">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-xl font-bold tracking-tight text-[#101B32] whitespace-nowrap shrink-0 font-display"
          >
            LinkQBase
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#how-it-works"
              className="hover:text-[#101B32] transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#esut-hub"
              className="hover:text-[#101B32] transition-colors whitespace-nowrap shrink-0"
            >
              ESUT Hub
            </a>
            <a
              href="#architecture"
              className="hover:text-[#101B32] transition-colors whitespace-nowrap shrink-0"
            >
              Queue Engine
            </a>
            <a
              href="#intelligence"
              className="hover:text-[#101B32] transition-colors whitespace-nowrap shrink-0"
            >
              AI Analytics
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="px-5 py-2.5 bg-[#101B32] text-white text-sm font-semibold rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {signingIn ? 'Connecting...' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Split */}
        <section className="max-w-7xl mx-auto px-6 pt-14 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid lg:grid-cols-12 gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-semibold text-[#0284C7] tracking-tight mb-3">
                Connect. Queue. Get Served.
              </p>
              <h1 className="text-4xl lg:text-5xl font-bold tracking-tight text-[#101B32] leading-[1.12] [text-wrap:balance] mb-5">
                Eliminate physical queues with live digital dispatch.
              </h1>
              <p className="text-base lg:text-lg text-slate-600 leading-relaxed max-w-xl mb-8">
                LinkQBase replaces crowded waiting rooms with atomic virtual tickets, real-time
                queue tracking, deterministic wait-time predictions, and AI operational intelligence
                built for campus and enterprise service centres.
              </p>

              {authError && (
                <div className="mb-6 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">
                  {authError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={signingIn}
                  className="inline-flex items-center gap-2.5 px-6 py-3.5 bg-[#101B32] text-white text-sm font-semibold rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {signingIn ? 'Opening Google Sign-In...' : 'Sign in with Google'}
                  <ArrowRight className="w-4 h-4 text-[#38BDF8]" />
                </button>
                <a
                  href="#esut-hub"
                  className="inline-flex items-center gap-2 px-5 py-3.5 bg-white border border-slate-200 text-[#101B32] text-sm font-semibold rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  Explore ESUT Demo Desks
                </a>
              </div>

              <div className="mt-10 pt-6 border-t border-slate-200 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500">
                <span>Role-Based Access Control</span>
                <span aria-hidden="true">·</span>
                <span>Atomic Firestore Transactions</span>
                <span aria-hidden="true">·</span>
                <span>Real-Time Queue Sync</span>
              </div>
            </div>

            {/* Right Architectural Visual (Custom SVG/UI preview) */}
            <div className="lg:col-span-6 flex">
              <div className="w-full bg-[#101B32] text-white rounded-2xl p-7 lg:p-9 flex flex-col justify-between border border-slate-800">
                <div>
                  <div className="flex items-center justify-between border-b border-white/10 pb-5 mb-6">
                    <div>
                      <p className="text-xs text-[#38BDF8] font-medium">
                        Demonstration Environment · ESUT Agbani
                      </p>
                      <h2 className="text-lg font-semibold mt-1">Live Virtual Ticket Flow</h2>
                    </div>
                    <span className="font-mono text-xs text-slate-300">Session Preview</span>
                  </div>

                  {/* Ticket Card */}
                  <div className="bg-white/5 border border-white/10 rounded-xl p-5 mb-6">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-xs text-slate-400">Active Service Point</p>
                        <p className="text-base font-semibold mt-0.5">ESUT ICT Centre</p>
                        <p className="text-xs text-slate-400 mt-1">
                          ICT Complex, Ground Floor · 08:00 – 16:30
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-slate-400">Ticket Number</p>
                        <p className="font-mono text-2xl font-bold text-[#38BDF8] mt-0.5">
                          ICT-014
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-4 mt-6 pt-5 border-t border-white/10">
                      <div>
                        <p className="text-xs text-slate-400">Queue Position</p>
                        <p className="font-mono text-xl font-semibold mt-1">#2</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Predicted Wait</p>
                        <p className="font-mono text-xl font-semibold mt-1">~12 min</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Ticket State</p>
                        <p className="text-sm font-semibold text-[#22C55E] mt-1.5">
                          Waiting · Synced
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Sequence progression */}
                <div className="grid grid-cols-4 gap-2 pt-2 text-center">
                  {[
                    { step: '01', label: 'Waiting' },
                    { step: '02', label: 'Called' },
                    { step: '03', label: 'Serving' },
                    { step: '04', label: 'Completed' },
                  ].map((item, idx) => (
                    <div
                      key={item.step}
                      className={`rounded-lg py-2.5 px-2 border text-xs ${
                        idx === 1
                          ? 'bg-[#38BDF8]/15 border-[#38BDF8]/40 text-[#38BDF8] font-semibold'
                          : 'bg-white/5 border-white/10 text-slate-300'
                      }`}
                    >
                      <span className="font-mono block text-[11px] opacity-75">{item.step}</span>
                      <span>{item.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 4-column summary strip below hero */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-12">
            {[
              {
                icon: Ticket,
                title: 'Unique Sequential Tickets',
                detail: 'One active ticket lock per customer per service point.',
              },
              {
                icon: Clock,
                title: 'Wait-Time Prediction',
                detail: 'Calculated from live queue depth and historical service speed.',
              },
              {
                icon: Bell,
                title: 'Turn Notifications',
                detail: 'Instant alerts when issued, approaching turn, or called.',
              },
              {
                icon: ShieldCheck,
                title: 'Server-Authoritative',
                detail: 'Concurrency-safe transactions and role-verified operations.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3.5"
              >
                <div className="p-2 rounded-lg bg-slate-100 text-[#101B32] shrink-0">
                  <item.icon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#101B32]">{item.title}</h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">{item.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* How It Works / 3 Roles */}
        <section id="how-it-works" className="border-t border-slate-200 bg-white py-16">
          <div className="max-w-7xl mx-auto px-6">
            <div className="max-w-2xl mb-10">
              <h2 className="text-2xl lg:text-3xl font-bold text-[#101B32] tracking-tight">
                Three dedicated workspaces, synchronized in real time.
              </h2>
              <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                Every participant interacts through an interface tailored to their exact operational
                permissions.
              </p>
            </div>

            <div className="grid md:grid-cols-3 gap-6">
              {[
                {
                  role: '01. Customer Portal',
                  icon: Users,
                  summary:
                    'Browse campus or enterprise organizations, join open queues remotely, track your live position and predicted wait time, receive call notifications, and cancel anytime.',
                },
                {
                  role: '02. Staff Operations Desk',
                  icon: Layers,
                  summary:
                    'Monitor waiting visitors, call the next sequential ticket, transition visitors from called to serving to completed, skip absent visitors, and pause or resume service.',
                },
                {
                  role: '03. Organization Admin Console',
                  icon: Sparkles,
                  summary:
                    'Manage service points, operating hours, and staff permissions, inspect throughput charts, and generate Gemini AI operational bottleneck analyses.',
                },
              ].map((card) => (
                <div
                  key={card.role}
                  className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-6"
                >
                  <div className="flex items-center gap-2.5 text-[#101B32] mb-3">
                    <card.icon className="w-5 h-5 text-[#0284C7]" />
                    <h3 className="text-base font-semibold">{card.role}</h3>
                  </div>
                  <p className="text-sm text-slate-600 leading-relaxed">{card.summary}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ESUT Initial Demonstration Environment */}
        <section id="esut-hub" className="border-t border-slate-200 py-16">
          <div className="max-w-7xl mx-auto px-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Initial Demonstration Environment · Preview Catalog
                </p>
                <h2 className="text-2xl lg:text-3xl font-bold text-[#101B32] tracking-tight mt-1">
                  Enugu State University of Science and Technology (ESUT)
                </h2>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="px-4 py-2.5 bg-[#101B32] text-white text-sm font-medium rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign in to Join ESUT Queues
              </button>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {ESUT_PREVIEW_DESKS.map((desk) => (
                <div
                  key={desk.prefix}
                  className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <h3 className="text-base font-semibold text-[#101B32]">{desk.name}</h3>
                      <span className="font-mono text-xs font-semibold text-[#0284C7]">
                        {desk.prefix}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mb-3">
                      {desk.location} · Avg {desk.avgMin} min/visit
                    </p>
                    <p className="text-sm text-slate-600 leading-relaxed">{desk.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Architecture & AI Analytics */}
        <section id="architecture" className="border-t border-slate-200 bg-[#101B32] text-white py-16">
          <div className="max-w-7xl mx-auto px-6 grid md:grid-cols-2 gap-10" id="intelligence">
            <div>
              <h2 className="text-2xl font-bold tracking-tight mb-3">
                Concurrency-Safe Queue Engine
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Simultaneous queue join requests are serialized per service point and committed
                inside atomic Firestore transactions paired with deterministic active-ticket locks,
                guaranteeing zero duplicate ticket numbers and zero double-bookings.
              </p>
            </div>
            <div>
              <h2 className="text-2xl font-bold tracking-tight mb-3">
                Grounded Predictive Intelligence
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Waiting times are deterministically computed from real queue depth and rolling
                service durations, while Gemini AI inspects operational snapshots to surface
                bottlenecks, recurring peak-hour delays, and staffing recommendations.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-6">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>LinkQBase · Connect. Queue. Get Served.</span>
          <span>Genesys Campus Connect Hackathon MVP</span>
        </div>
      </footer>
    </div>
  );
}
