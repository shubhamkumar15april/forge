"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Search, ShieldAlert } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FORM_WIDE, OptionalSection } from "@/components/ui/form-section";
import { MoneyInput } from "@/components/ui/money-input";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { MemberStatusBadge } from "@/components/members/member-status-badge";
import { NEW_STUDENT_CHOICES, NewStudentOptions, rememberLoginResult } from "@/components/members/new-student-options";
import { EMPTY_PROFILE, PictureField, profileBody } from "@/components/members/student-fields";
import { CollectPaymentDialog, type NewInvoice } from "@/components/billing/collect-payment-dialog";
import { errorText, feeText, inputClass } from "@/components/batches/shared";
import { can } from "@/lib/access/permissions";
import { branchDay } from "@/lib/branch-day";
import { formatMoneyMinor } from "@/lib/format";
import { ageFrom, GENDERS, MARITAL_STATUSES, oneYearAfter, RELATIONS, uploadStudentFile } from "@/lib/students/profile";
import type { BatchSummary } from "@/lib/dance/dance-api";
import { useDanceApi } from "@/lib/dance/dance-api";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";

interface DuplicateCandidate {
  id: string;
  memberCode: string;
  displayName: string;
  phone: string | null;
  accessStatus: string;
  matchReason: string;
  phoneConflict: boolean;
}

export interface MemberAddWorkspaceProps {
  onCreated?: (member: { id: string; memberCode: string; displayName: string }) => void;
  onSelectExisting?: (memberId: string, action: "account" | "enroll") => void;
  onCancel?: () => void;
}

interface PlanOption { id: string; name: string; versionId: string; priceMinor: number; days: number; currency: string }
interface TrainerChoice { id: string; name: string; status: string }
interface PlanRow { id: string; name: string; active: boolean; versions: { id: string; priceMinor: number; durationDays: number; currency: string; effectiveFrom: string }[] }
type DiscountMode = "once" | "always" | "custom";

interface Created {
  id: string; memberCode: string; displayName: string; phone: string;
  invoice: NewInvoice | null;
  login: { email: string } | null;
  loginNote: string | null;
}

const rupees = (value: string) => Math.max(0, Math.round((Number(value) || 0) * 100));

function normalizeDigits(raw: string): string {
  return raw.replace(/\D+/g, "");
}

function FormField({
  id,
  label,
  required = false,
  hint,
  className = "",
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-xs font-medium">
        {label}
        {required ? <RequiredMark /> : null}
      </label>
      {children}
      {hint ? <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{hint}</p> : null}
    </div>
  );
}

export function MemberAddWorkspace({
  onCreated,
  onSelectExisting,
  onCancel,
}: MemberAddWorkspaceProps) {
  const router = useRouter();
  const demo = isDemoMode();
  const { state: demoState, createMember, enrollMember, getDerivedMemberStatus } = useDemoStore();
  const { user, authenticated, branchId, branchCurrency, branchTimeZone, apiFetch } = useSession();
  const me = demo ? { role: demoState.activeRole } : user;
  /** Without these a person can register a student but not put them on a fee. */
  const canEnrol = can(me, "students.enrol") && can(me, "plans.view");
  const currency = branchCurrency ?? "INR";
  const today = demo ? demoState.todayGymDay : branchDay(branchTimeZone);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [photo, setPhoto] = useState<File | null>(null);
  const [document1, setDocument1] = useState<File | null>(null);
  const [document2, setDocument2] = useState<File | null>(null);
  const [batchId, setBatchId] = useState("");
  const [planId, setPlanId] = useState("");
  const [instructorId, setInstructorId] = useState("");
  const [joinChat, setJoinChat] = useState(true);
  const [discount, setDiscount] = useState("");
  const [discountMode, setDiscountMode] = useState<DiscountMode>("once");
  const [discountTimes, setDiscountTimes] = useState("3");
  const [admission, setAdmission] = useState("");
  const [joinedOn, setJoinedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState<string | null>(null);
  const [allowDuplicatePhone, setAllowDuplicatePhone] = useState(false);
  const [duplicatePhoneReason, setDuplicatePhoneReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [choices, setChoices] = useState(NEW_STUDENT_CHOICES);
  const dance = useDanceApi();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  /** Pressing Create again after a dropped connection must not enrol twice. */
  const attempt = useRef<{ body: string; key: string } | null>(null);
  /** A file that has already gone up is not sent again when the form is corrected. */
  const uploaded = useRef(new Map<File, string>());

  const [batches, setBatches] = useState<BatchSummary[] | null>(null);
  const [serverPlans, setServerPlans] = useState<PlanOption[] | null>(null);
  const [serverTrainers, setServerTrainers] = useState<TrainerChoice[]>([]);

  useEffect(() => {
    if (!demo && !authenticated) return;
    let active = true;
    const failed = (problem: unknown) => active && setError(errorText(problem, "The batches and fee plans could not be loaded. Reload the page to try again."));
    dance.listBatches().then((list) => active && setBatches(list.filter((b) => b.status === "active")), failed);
    if (!demo) {
      if (can(user, "plans.view")) {
        apiFetch<{ items: PlanRow[] }>("/api/v1/plans", { fresh: true }).then(({ data }) => {
          if (!active) return;
          const day = branchDay(branchTimeZone);
          setServerPlans(data.items.filter((p) => p.active).flatMap((p) => {
            const v = p.versions.filter((item) => item.effectiveFrom.slice(0, 10) <= day).at(-1);
            return v ? [{ id: p.id, name: p.name, versionId: v.id, priceMinor: v.priceMinor, days: v.durationDays, currency: v.currency }] : [];
          }));
        }, failed);
      }
      if (can(user, "instructors.view")) {
        apiFetch<{ items: TrainerChoice[] }>("/api/v1/trainers", { fresh: true }).then(({ data }) => active && setServerTrainers(data.items), failed);
      }
    }
    return () => { active = false; };
  }, [apiFetch, authenticated, branchTimeZone, dance, demo, user]);

  const plans: PlanOption[] = demo
    ? demoState.plans.filter((p) => p.active).flatMap((p) => {
      const v = p.versions.find((item) => item.id === p.currentVersionId);
      return v ? [{ id: p.id, name: p.name, versionId: v.id, priceMinor: v.priceMinor, days: v.durationDays, currency: v.currency }] : [];
    })
    : serverPlans ?? [];
  const trainers: TrainerChoice[] = (demo ? demoState.trainers : serverTrainers).filter((t) => t.status === "active");

  const batch = batches?.find((b) => b.id === batchId) ?? null;
  const plan = plans.find((p) => p.id === planId) ?? null;
  const batchTrainers = trainers.filter((t) => batch?.instructorIds?.includes(t.id));
  const trainerChoices = batchTrainers.length ? batchTrainers : trainers;
  const joined = joinedOn || today;
  const expires = expiresOn ?? oneYearAfter(joined);
  const cost = plan?.priceMinor ?? 0;
  const off = Math.min(rupees(discount), cost);
  const admissionMinor = rupees(admission);
  const total = cost - off + admissionMinor;

  const chooseBatch = (id: string) => {
    setBatchId(id);
    const next = batches?.find((b) => b.id === id);
    if (!next) return;
    if (next.planId && plans.some((p) => p.id === next.planId)) setPlanId(next.planId);
    const own = next.instructorIds ?? [];
    setInstructorId((current) => (own.includes(current) ? current : own[0] ?? ""));
  };

  const [serverMatches, setServerMatches] = useState<DuplicateCandidate[]>([]);
  const [checkingDupes, setCheckingDupes] = useState(false);

  const typedFullName = `${firstName} ${lastName}`.trim();
  const typedPhone = phone.trim();
  const typedEmail = email.trim();
  const typedDigits = normalizeDigits(typedPhone);

  const hasAnyDraftInput =
    typedFullName.length >= 1 || typedPhone.length >= 1 || typedEmail.length >= 2;

  // Demo mode live duplication matches computed synchronously as staff types
  const demoMatches = useMemo<DuplicateCandidate[]>(() => {
    if (!demo || !hasAnyDraftInput) return [];
    const nameTokens = typedFullName.toLowerCase().split(/\s+/).filter(Boolean);
    const emailLower = typedEmail.toLowerCase();

    const hits: DuplicateCandidate[] = [];
    for (const m of demoState.members) {
      if (m.status === "anonymized") continue;
      const fullName = `${m.firstName} ${m.lastName}`.trim();
      const lowerName = fullName.toLowerCase();
      const memberDigits = normalizeDigits(m.phone ?? "");
      const memberEmailLower = (m.email ?? "").toLowerCase();

      const phoneMatches =
        typedDigits.length >= 4 &&
        memberDigits.length >= 4 &&
        (memberDigits.endsWith(typedDigits) || typedDigits.endsWith(memberDigits) || memberDigits.includes(typedDigits));
      const exactPhone =
        typedDigits.length >= 7 &&
        memberDigits.length >= 7 &&
        (memberDigits === typedDigits || memberDigits.slice(-10) === typedDigits.slice(-10));
      const nameMatches =
        nameTokens.length > 0 && nameTokens.every((tok) => lowerName.includes(tok));
      const partialNameMatches =
        !nameMatches &&
        typedFullName.length >= 2 &&
        (lowerName.includes(typedFullName.toLowerCase()) ||
          (firstName.trim().length >= 2 && m.firstName.toLowerCase().includes(firstName.trim().toLowerCase())) ||
          (lastName.trim().length >= 2 && m.lastName.toLowerCase().includes(lastName.trim().toLowerCase())));
      const emailMatches = emailLower.length >= 3 && memberEmailLower.includes(emailLower);

      if (phoneMatches || nameMatches || partialNameMatches || emailMatches) {
        const reasons: string[] = [];
        if (exactPhone) reasons.push("Exact phone match");
        else if (phoneMatches) reasons.push("Similar phone");
        if (nameMatches || partialNameMatches) reasons.push("Matching name");
        if (emailMatches) reasons.push("Matching email");

        hits.push({
          id: m.id,
          memberCode: m.memberCode,
          displayName: fullName,
          phone: m.phone,
          accessStatus: getDerivedMemberStatus(m.id),
          matchReason: reasons.join(" · "),
          phoneConflict: exactPhone,
        });
      }
    }
    return hits.slice(0, 8);
  }, [demo, demoState.members, firstName, getDerivedMemberStatus, hasAnyDraftInput, lastName, typedDigits, typedEmail, typedFullName]);

  // Server mode live duplication matches queried as soon as user starts writing
  useEffect(() => {
    if (demo || !authenticated) return;
    if (!hasAnyDraftInput) {
      return;
    }

    let active = true;
    const timer = window.setTimeout(async () => {
      setCheckingDupes(true);
      try {
        const terms = new Set<string>();
        if (typedFullName.length >= 1) terms.add(typedFullName);
        if (firstName.trim().length >= 2 && lastName.trim().length >= 1) terms.add(firstName.trim());
        if (typedDigits.length >= 4) terms.add(typedDigits.slice(-10));
        else if (typedPhone.length >= 3) terms.add(typedPhone);
        if (typedEmail.length >= 3) terms.add(typedEmail);

        const responses = await Promise.all(
          Array.from(terms).slice(0, 3).map((q) =>
            apiFetch<{
              items: {
                id: string;
                memberCode: string;
                displayName: string;
                phone: string | null;
                accessStatus: string;
              }[];
            }>(`/api/v1/members?q=${encodeURIComponent(q)}&limit=6`).catch(() => ({
              data: { items: [] },
            })),
          ),
        );
        if (!active) return;

        const merged = new Map<string, DuplicateCandidate>();
        for (const res of responses) {
          for (const item of res.data.items) {
            if (merged.has(item.id)) continue;
            const itemDigits = normalizeDigits(item.phone ?? "");
            const exactPhone =
              typedDigits.length >= 7 &&
              itemDigits.length >= 7 &&
              (itemDigits === typedDigits || itemDigits.slice(-10) === typedDigits.slice(-10));
            const similarPhone =
              !exactPhone &&
              typedDigits.length >= 4 &&
              itemDigits.includes(typedDigits);
            const nameHit =
              typedFullName.length >= 1 &&
              item.displayName.toLowerCase().includes(firstName.trim().toLowerCase() || lastName.trim().toLowerCase());

            const reasons: string[] = [];
            if (exactPhone) reasons.push("Exact phone conflict");
            else if (similarPhone) reasons.push("Similar phone");
            if (nameHit) reasons.push("Similar name");
            if (reasons.length === 0) reasons.push("Potential match");

            merged.set(item.id, {
              id: item.id,
              memberCode: item.memberCode,
              displayName: item.displayName,
              phone: item.phone,
              accessStatus: item.accessStatus,
              matchReason: reasons.join(" · "),
              phoneConflict: exactPhone,
            });
          }
        }
        setServerMatches(Array.from(merged.values()).slice(0, 8));
      } finally {
        if (active) setCheckingDupes(false);
      }
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [apiFetch, authenticated, branchId, demo, firstName, hasAnyDraftInput, lastName, typedDigits, typedEmail, typedFullName, typedPhone]);

  const matches = demo ? demoMatches : hasAnyDraftInput ? serverMatches : [];
  const hasPhoneConflict = matches.some((m) => m.phoneConflict);
  const age = ageFrom(profile.dateOfBirth, today);
  const setProfilePatch = (patch: Partial<typeof profile>) => setProfile((current) => ({ ...current, ...patch }));
  const hasDiscountOrAdmission = off > 0 || admissionMinor > 0;
  const hasPictures = Boolean(photo || document1 || document2);
  const hasPersonalDetails = Boolean(profile.dateOfBirth || profile.address.trim());
  const hasEmergencyContact = Boolean(profile.emergencyContact.trim());
  const hasNotes = Boolean(notes.trim());

  const problem = () => {
    if (!firstName.trim() || !lastName.trim()) return "Enter the student's first and last name.";
    if (!phone.trim()) return "Enter the student's contact number.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter the student's email address. It is their app username.";
    if (!profile.gender) return "Choose a gender.";
    if (!profile.maritalStatus) return "Choose a status.";
    if (!canEnrol) return null;
    if (!batch) return "Choose a batch.";
    if (!plan) return "Choose a membership.";
    if (rupees(discount) >= cost && rupees(discount) > 0) return "The discount must be less than the membership cost.";
    if (discount && discountMode === "custom" && !(Number(discountTimes) >= 1)) return "Enter how many payments get the discount.";
    if (!joined) return "Enter the joining date.";
    if (!expires || expires <= joined) return "The expiry date must be after the joining date.";
    if (trainerChoices.length && !trainerChoices.some((t) => t.id === instructorId)) return "Choose an instructor.";
    return null;
  };

  const done = (student: Created) => {
    setCreated(null);
    if (onCreated) onCreated({ id: student.id, memberCode: student.memberCode, displayName: student.displayName });
    else router.push(`/members/${student.id}`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const wrong = problem();
    if (wrong) {
      setError(wrong);
      return;
    }
    const person = {
      firstName: firstName.trim(), lastName: lastName.trim(), phone: phone.trim(), email: email.trim(), notes: notes.trim() || null,
    };
    const displayName = `${person.firstName} ${person.lastName}`;
    const times = discountMode === "once" ? 1 : discountMode === "custom" ? Math.floor(Number(discountTimes)) : null;
    const chats = [...new Set([...choices.chatGroupIds, ...(canEnrol && joinChat && batch ? [batch.id] : [])])];
    const money = off > 0 ? { discountMinor: off, discountTimes: times } : {};

    setSubmitting(true);
    try {
      if (demo) {
        const extra = { ...person, ...profileBody(profile), expiresOn: canEnrol ? expires : null };
        const result = canEnrol && plan
          ? enrollMember({ newMember: { ...extra, ...money }, planVersionId: plan.versionId, startDate: joined, trainerId: instructorId || null, admissionFeeMinor: admissionMinor })
          : createMember(extra);
        if (!result.ok || !result.data) throw new Error(result.error ?? "Failed to create student.");
        const data = "member" in result.data ? result.data : { member: result.data, invoice: null };
        if (batch) await dance.addStudent(batch.id, data.member.id);
        for (const group of chats) if (group !== batch?.id) await dance.addStudent(group, data.member.id).catch(() => undefined);
        const student: Created = {
          id: data.member.id, memberCode: data.member.memberCode, displayName, phone: person.phone, login: null, loginNote: null,
          invoice: data.invoice ? { id: data.invoice.id, number: data.invoice.number, totalMinor: data.invoice.totalMinor, currency: data.invoice.currency } : null,
        };
        if (student.invoice) setCreated(student);
        else done(student);
        return;
      }

      const send = async (file: File | null) => {
        if (!file) return undefined;
        const ref = uploaded.current.get(file) ?? await uploadStudentFile(apiFetch, file);
        uploaded.current.set(file, ref);
        return ref;
      };
      const body = {
        ...person,
        ...profileBody(profile),
        photoRef: await send(photo), document1Ref: await send(document1), document2Ref: await send(document2),
        legacyReference: null,
        allowDuplicatePhone,
        duplicatePhoneReason: allowDuplicatePhone ? duplicatePhoneReason.trim() : null,
      };
      type Login = { status: string; reason?: string; email?: string };
      let student: Created;
      let login: Login | undefined;
      if (canEnrol && plan) {
        const request = {
          memberId: null, member: { ...body, expiresOn: expires, ...money }, planVersionId: plan.versionId, startDate: joined,
          trainerId: instructorId || null, batchId: batch?.id ?? null, admissionFeeMinor: admissionMinor,
          createLogin: choices.createLogin, chatGroupIds: chats,
        };
        const same = JSON.stringify(request);
        if (attempt.current?.body !== same) attempt.current = { body: same, key: crypto.randomUUID() };
        const { data } = await apiFetch<{ member: { id: string; memberCode: string }; invoice: NewInvoice; appLogin?: Login }>("/api/v1/enrollments", {
          method: "POST", idempotencyKey: attempt.current.key, body: request,
        });
        login = data.appLogin;
        student = { id: data.member.id, memberCode: data.member.memberCode, displayName, phone: person.phone, invoice: data.invoice, login: null, loginNote: null };
      } else {
        const { data } = await apiFetch<{ id: string; memberCode: string; appLogin?: Login }>("/api/v1/members", {
          method: "POST", body: { ...body, createLogin: choices.createLogin, chatGroupIds: chats },
        });
        login = data.appLogin;
        student = { id: data.id, memberCode: data.memberCode ?? "", displayName, phone: person.phone, invoice: null, login: null, loginNote: null };
      }
      rememberLoginResult(student.id, login);
      student.login = login?.status === "created" && login.email ? { email: login.email } : null;
      student.loginNote = login?.status === "skipped" ? login.reason ?? null : null;
      if (student.invoice) setCreated(student);
      else done(student);
    } catch (err) {
      setError(err instanceof ApiProblemError || err instanceof Error ? err.message : "Failed to create student.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <form className="@container" onSubmit={handleSubmit} noValidate onChange={() => setError(null)}>
        <Card className="space-y-4">
          <div className="space-y-0.5">
            <CardTitle>Who is enrolling?</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Required fields are marked *. The student ID is generated automatically.
            </p>
          </div>

          <div className="space-y-5">
            {/* Core required details (matches v2 New enquiry compact 3-column grid) */}
            <div role="group" aria-label="Student details" className="grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-3">
              <FormField id="first-name" label="First name" required>
                <input id="first-name" required autoComplete="off" value={firstName} onChange={(e) => setFirstName(e.target.value)} className={inputClass} />
              </FormField>
              <FormField id="last-name" label="Last name" required>
                <input id="last-name" required autoComplete="off" value={lastName} onChange={(e) => setLastName(e.target.value)} className={inputClass} />
              </FormField>
              <FormField id="phone" label="Contact" required>
                <input id="phone" type="tel" required autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Mobile number" className={inputClass} />
              </FormField>
              <FormField id="email" label="Email" required>
                <input id="email" type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className={inputClass} />
              </FormField>
              <FormField id="new-gender" label="Gender" required>
                <select id="new-gender" required value={profile.gender} onChange={(e) => setProfilePatch({ gender: e.target.value })} className={inputClass}>
                  <option value="">Select</option>
                  {GENDERS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </FormField>
              <FormField id="new-marital" label="Status" required>
                <select id="new-marital" required value={profile.maritalStatus} onChange={(e) => setProfilePatch({ maritalStatus: e.target.value })} className={inputClass}>
                  <option value="">Select</option>
                  {MARITAL_STATUSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </FormField>
            </div>

            {canEnrol ? (
              <div className="space-y-4 border-t border-[var(--color-border)] pt-5">
                <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">Batch &amp; fee</h3>
                <div role="group" aria-label="Enrolment details" className="grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-3">
                  <FormField id="batch" label="Batch" required>
                    <select id="batch" required value={batchId} onChange={(e) => chooseBatch(e.target.value)} className={inputClass}>
                      <option value="">{batches ? "Select" : "Loading…"}</option>
                      {batches?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                    {batches && !batches.length ? <p className="mt-1 text-xs">No batches yet. <Link href="/batches" className="font-semibold underline">Create a batch first</Link>.</p> : null}
                  </FormField>
                  <FormField id="instructor" label="Instructor" required={trainerChoices.length > 0}>
                    <select id="instructor" value={instructorId} onChange={(e) => setInstructorId(e.target.value)} className={inputClass}>
                      <option value="">{trainerChoices.length ? "Select" : "No instructors yet"}</option>
                      {trainerChoices.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </FormField>
                  <FormField id="membership" label="Membership" required>
                    <select id="membership" required value={planId} onChange={(e) => setPlanId(e.target.value)} className={inputClass}>
                      <option value="">Select</option>
                      {plans.map((p) => <option key={p.id} value={p.id}>{p.name}: {feeText(p.priceMinor, p.days, p.currency)}</option>)}
                    </select>
                    {(demo || serverPlans) && !plans.length ? <p className="mt-1 text-xs">No fee plans yet. Add a fee to the batch first.</p> : null}
                  </FormField>
                  <FormField id="joined" label="Member joining from" required>
                    <input id="joined" type="date" required value={joined} onChange={(e) => setJoinedOn(e.target.value)} className={inputClass} />
                  </FormField>
                  <FormField id="expires" label="Expire on" required hint="Fees are still charged for each period of the membership.">
                    <input id="expires" type="date" required min={joined} value={expires} onChange={(e) => setExpiresOn(e.target.value)} className={inputClass} />
                  </FormField>
                  <FormField id="total" label="Amount to be paid">
                    <output id="total" className={`${inputClass} flex items-center justify-between gap-2 bg-[var(--color-bg-subtle)]/50 tabular-nums`}>
                      <span className="text-base font-bold text-[var(--color-accent-text)]">{formatMoneyMinor(total, plan?.currency ?? currency)}</span>
                      {plan && (off > 0 || admissionMinor > 0) ? (
                        <span className="text-xs text-[var(--color-text-secondary)]">Base {formatMoneyMinor(cost, plan.currency)}</span>
                      ) : null}
                    </output>
                    <output id="cost" className="sr-only">{plan ? formatMoneyMinor(cost, plan.currency) : "From the batch"}</output>
                  </FormField>
                  {batch ? (
                    <label className="col-span-full flex min-h-10 items-center gap-2.5 text-sm">
                      <input type="checkbox" className="size-4 shrink-0" checked={joinChat} onChange={(e) => setJoinChat(e.target.checked)} />
                      Add to the group chat of {batch.name}
                    </label>
                  ) : null}
                </div>

                <OptionalSection
                  title="Discount & admission fee"
                  hint="Optional. Apply a fee discount or add a one-time admission charge."
                  filled={hasDiscountOrAdmission}
                >
                  <FormField id="discount" label={`Discount (${currency})`}>
                    <MoneyInput
                      id="discount"
                      value={discount}
                      symbol={currency === "INR" ? "₹" : ""}
                      onValueChange={setDiscount}
                      className={inputClass}
                    />
                  </FormField>
                  <FormField id="admission" label={`Admission fee (${currency})`}>
                    <MoneyInput
                      id="admission"
                      value={admission}
                      symbol={currency === "INR" ? "₹" : ""}
                      onValueChange={setAdmission}
                      className={inputClass}
                    />
                  </FormField>
                  {rupees(discount) > 0 ? (
                    <>
                      <FormField id="discount-mode" label="Discount applies" className={discountMode === "custom" ? "" : FORM_WIDE}>
                        <select id="discount-mode" value={discountMode} onChange={(e) => setDiscountMode(e.target.value as DiscountMode)} className={inputClass}>
                          <option value="once">One time</option>
                          <option value="always">Every time</option>
                          <option value="custom">Custom</option>
                        </select>
                      </FormField>
                      {discountMode === "custom" ? (
                        <FormField id="discount-times" label="Number of payments">
                          <WholeNumberInput id="discount-times" value={discountTimes} onValueChange={setDiscountTimes} className={inputClass} />
                        </FormField>
                      ) : null}
                    </>
                  ) : null}
                </OptionalSection>
              </div>
            ) : null}

            {/* Collapsible optional sections (exact v2 lead-new-screen.tsx pattern) */}
            <h3 className="border-t border-[var(--color-border)] pt-5 text-sm font-semibold">Optional details</h3>
            <div className="space-y-3">
              <OptionalSection
                title="Personal details"
                hint="Optional. Date of birth and home address can be added later."
                filled={hasPersonalDetails}
              >
                <FormField id="new-dob" label="Date of birth">
                  <input id="new-dob" type="date" max={today} value={profile.dateOfBirth} onChange={(e) => setProfilePatch({ dateOfBirth: e.target.value })} className={inputClass} />
                </FormField>
                <FormField id="new-age" label="Age">
                  <output id="new-age" className={`${inputClass} flex items-center bg-[var(--color-bg-subtle)]/50`}>{age === null ? "From date of birth" : `${age} years`}</output>
                </FormField>
                <FormField id="new-address" label="Address" className={FORM_WIDE}>
                  <textarea id="new-address" rows={2} maxLength={500} value={profile.address} onChange={(e) => setProfilePatch({ address: e.target.value })} placeholder="House, street, area, city, PIN code" className={`${inputClass} py-2`} />
                </FormField>
              </OptionalSection>

              <OptionalSection
                title="Emergency contact"
                hint="Optional. Whom to call if something happens at the studio."
                filled={hasEmergencyContact}
              >
                <FormField id="new-emergency" label="Phone number">
                  <input id="new-emergency" type="tel" maxLength={32} value={profile.emergencyContact} onChange={(e) => setProfilePatch({ emergencyContact: e.target.value })} placeholder="+919000000099" className={inputClass} />
                </FormField>
                {profile.emergencyContact.trim() ? (
                  <FormField id="new-relation" label="Relation">
                    <select id="new-relation" value={profile.emergencyRelation} onChange={(e) => setProfilePatch({ emergencyRelation: e.target.value })} className={inputClass}>
                      <option value="">Select</option>
                      {RELATIONS.map((relation) => <option key={relation} value={relation}>{relation}</option>)}
                    </select>
                  </FormField>
                ) : null}
              </OptionalSection>

              <OptionalSection
                title="Photo & ID documents"
                hint="Optional. PNG or JPEG for profile photo and ID card copies."
                filled={hasPictures}
              >
                <div className={FORM_WIDE}>
                  <PictureField id="photo" label="Profile photo" file={photo} onChange={setPhoto} />
                </div>
                <PictureField id="document1" label="Document 1" file={document1} onChange={setDocument1} hint="For example the front of an ID card." />
                <PictureField id="document2" label="Document 2" file={document2} onChange={setDocument2} hint="For example the back of it." />
              </OptionalSection>

              <OptionalSection
                title="Remark"
                hint="Optional. Health issues, hearing difficulty, or anything else to know."
                filled={hasNotes}
              >
                <FormField id="notes" label="Notes" className={FORM_WIDE}>
                  <textarea id="notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Health issues, hearing difficulty or anything else to know" className={`${inputClass} py-2`} />
                </FormField>
              </OptionalSection>

              <NewStudentOptions value={choices} onChange={setChoices} skipGroupId={batch?.id} />
            </div>

            {!demo && user?.role === "owner" && (hasPhoneConflict || allowDuplicatePhone) ? (
              <div className="space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
                <label className="inline-flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={allowDuplicatePhone} onChange={(e) => setAllowDuplicatePhone(e.target.checked)} />
                  <span>Another student has this number. Use it anyway.</span>
                </label>
                {allowDuplicatePhone ? (
                  <input aria-label="Duplicate phone override reason" required placeholder="Reason, for example a family's shared number" value={duplicatePhoneReason}
                    onChange={(e) => setDuplicatePhoneReason(e.target.value)} className={inputClass} />
                ) : null}
              </div>
            ) : null}
          </div>

          <Notice tone="error">{error}</Notice>

          <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--color-border)] pt-4">
            <Button type="button" variant="ghost" allowOffline disabled={submitting} onClick={() => (onCancel ? onCancel() : router.push("/members"))}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Create student
            </Button>
          </div>
        </Card>
      </form>

      {created?.invoice ? (
        <CollectPaymentDialog
          student={{ id: created.id, name: created.displayName, memberCode: created.memberCode, phone: created.phone }}
          invoice={created.invoice}
          login={created.login}
          loginNote={created.loginNote}
          onDone={() => done(created)}
        />
      ) : null}

      {/* Bottom Live Duplication Check Panel (updates immediately as staff writes name/phone/email) */}
      <Card
        aria-live="polite"
        className={
          hasPhoneConflict
            ? "space-y-3 border-[var(--color-warning)]/60 bg-[var(--color-warning)]/5"
            : "space-y-2.5"
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={
                hasPhoneConflict
                  ? "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-warning)]/20 text-[var(--color-warning-text)]"
                  : "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
              }
            >
              {hasPhoneConflict ? (
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Search className="h-4 w-4" aria-hidden="true" />
              )}
            </span>
            <div>
              <CardTitle className="text-sm">Live Duplication Check</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">
                {typedFullName
                  ? <>Draft name: <strong className="text-[var(--color-text-primary)]">{typedFullName}</strong>{typedPhone ? ` · ${typedPhone}` : ""}</>
                  : typedPhone
                    ? <>Draft contact: <strong className="text-[var(--color-text-primary)]">{typedPhone}</strong></>
                    : "Students of this branch are compared by name, phone, and email as you type."}
              </p>
            </div>
          </div>
          {checkingDupes ? (
            <span className="text-xs font-medium text-[var(--color-text-secondary)]">Checking…</span>
          ) : hasAnyDraftInput ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-0.5 text-xs font-medium">
              {matches.length > 0 ? (
                <>
                  <AlertTriangle className="h-3.5 w-3.5 text-[var(--color-warning-text)]" aria-hidden="true" />
                  <span>{matches.length} possible duplicate{matches.length === 1 ? "" : "s"}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--color-success-text)]" aria-hidden="true" />
                  <span>No match</span>
                </>
              )}
            </span>
          ) : null}
        </div>

        {hasAnyDraftInput ? (
          matches.length > 0 ? (
            <ul className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)]">
              {matches.map((match) => (
                <li
                  key={match.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--color-text-primary)]">
                        {match.displayName}
                      </span>
                      <span className="text-xs text-[var(--color-text-secondary)] tabular-nums">
                        {match.memberCode}
                      </span>
                      <MemberStatusBadge status={match.accessStatus} />
                      <span
                        className={
                          match.phoneConflict
                            ? "rounded-full bg-[var(--color-danger-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--color-danger-text)]"
                            : "rounded-full bg-[var(--color-warning)]/15 px-2 py-0.5 text-xs font-medium text-[var(--color-warning-text)]"
                        }
                      >
                        {match.matchReason}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {match.phone ?? "No phone on file"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onSelectExisting ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => onSelectExisting(match.id, "account")}
                        >
                          View account
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => onSelectExisting(match.id, "enroll")}
                        >
                          Enrol existing
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button asChild size="sm" variant="secondary">
                          <Link href={`/members/${match.id}`}>View account</Link>
                        </Button>
                        <Button asChild size="sm">
                          <Link href={`/enroll?memberId=${match.id}`}>Enrol existing</Link>
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : !checkingDupes ? (
            <p className="text-xs text-[var(--color-text-secondary)]">
              No student of this branch matched <strong>{typedFullName || typedPhone || typedEmail}</strong>.
            </p>
          ) : null
        ) : null}
      </Card>
    </div>
  );
}
