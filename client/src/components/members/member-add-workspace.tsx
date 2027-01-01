"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Search, ShieldAlert, UserPlus } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { MemberStatusBadge } from "@/components/members/member-status-badge";
import { NEW_STUDENT_CHOICES, NewStudentOptions, rememberLoginResult } from "@/components/members/new-student-options";
import { EMPTY_PROFILE, Field, PictureField, profileBody, ProfileFields } from "@/components/members/student-fields";
import { CollectPaymentDialog, type NewInvoice } from "@/components/billing/collect-payment-dialog";
import { errorText, feeText, inputClass } from "@/components/batches/shared";
import { can } from "@/lib/access/permissions";
import { branchDay } from "@/lib/branch-day";
import { formatMoneyMinor } from "@/lib/format";
import { oneYearAfter, uploadStudentFile } from "@/lib/students/profile";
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

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-3 text-sm font-bold">{title}</legend>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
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
      <Card>
        <div className="mb-4 flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
            <UserPlus className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <CardTitle>New student registration</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">Fields marked * are needed. The student ID is given automatically.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate onChange={() => setError(null)} className="space-y-6">
          <Section title="Student">
            <PictureField id="photo" label="Profile photo (optional)" file={photo} onChange={setPhoto} />
            <div className="hidden sm:block" />
            <Field id="first-name" label="First name" required>
              <input id="first-name" required value={firstName} onChange={(e) => setFirstName(e.target.value)} className={inputClass} />
            </Field>
            <Field id="last-name" label="Last name" required>
              <input id="last-name" required value={lastName} onChange={(e) => setLastName(e.target.value)} className={inputClass} />
            </Field>
            <Field id="phone" label="Contact" required>
              <input id="phone" type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Mobile number" className={inputClass} />
            </Field>
            <Field id="email" label="Email" required>
              <input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className={inputClass} />
            </Field>
            <ProfileFields idPrefix="new" value={profile} onChange={setProfile} today={today} />
          </Section>

          <Section title="ID documents (optional)">
            <PictureField id="document1" label="Document 1" file={document1} onChange={setDocument1} hint="PNG or JPEG, for example an ID card." />
            <PictureField id="document2" label="Document 2" file={document2} onChange={setDocument2} hint="PNG or JPEG, for example the back of it." />
          </Section>

          {canEnrol ? (
            <>
              <Section title="Batch and fee">
                <Field id="batch" label="Batch" required>
                  <select id="batch" required value={batchId} onChange={(e) => chooseBatch(e.target.value)} className={inputClass}>
                    <option value="">{batches ? "Select" : "Loading…"}</option>
                    {batches?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                  {batches && !batches.length ? <p className="mt-1 text-xs">No batches yet. <Link href="/batches" className="font-semibold underline">Create a batch first</Link>.</p> : null}
                </Field>
                <Field id="instructor" label="Instructor" required={trainerChoices.length > 0}>
                  <select id="instructor" value={instructorId} onChange={(e) => setInstructorId(e.target.value)} className={inputClass}>
                    <option value="">{trainerChoices.length ? "Select" : "No instructors yet"}</option>
                    {trainerChoices.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </Field>
                {batch ? (
                  <label className="flex min-h-11 items-center gap-3 text-sm sm:col-span-2">
                    <input type="checkbox" className="size-5 shrink-0" checked={joinChat} onChange={(e) => setJoinChat(e.target.checked)} />
                    Add to the group chat of {batch.name}
                  </label>
                ) : null}
                <Field id="membership" label="Membership" required>
                  <select id="membership" required value={planId} onChange={(e) => setPlanId(e.target.value)} className={inputClass}>
                    <option value="">Select</option>
                    {plans.map((p) => <option key={p.id} value={p.id}>{p.name}: {feeText(p.priceMinor, p.days, p.currency)}</option>)}
                  </select>
                  {(demo || serverPlans) && !plans.length ? <p className="mt-1 text-xs">No fee plans yet. Add a fee to the batch first.</p> : null}
                </Field>
                <Field id="cost" label="Membership cost">
                  <output id="cost" className={`${inputClass} flex items-center tabular-nums`}>{plan ? formatMoneyMinor(cost, plan.currency) : "From the batch"}</output>
                </Field>
                <Field id="discount" label={`Discount (${currency}, optional)`}>
                  <input id="discount" type="number" inputMode="decimal" min={0} step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} className={inputClass} />
                </Field>
                {rupees(discount) > 0 ? (
                  <div className="grid grid-cols-2 gap-3">
                    <Field id="discount-mode" label="Discount applies" className={discountMode === "custom" ? "" : "col-span-2"}>
                      <select id="discount-mode" value={discountMode} onChange={(e) => setDiscountMode(e.target.value as DiscountMode)} className={inputClass}>
                        <option value="once">One time</option>
                        <option value="always">Every time</option>
                        <option value="custom">Custom</option>
                      </select>
                    </Field>
                    {discountMode === "custom" ? (
                      <Field id="discount-times" label="Number of payments">
                        <WholeNumberInput id="discount-times" value={discountTimes} onValueChange={setDiscountTimes} className={inputClass} />
                      </Field>
                    ) : null}
                  </div>
                ) : <div className="hidden sm:block" />}
                <Field id="admission" label={`Admission fee (${currency}, optional)`}>
                  <input id="admission" type="number" inputMode="decimal" min={0} step="0.01" value={admission} onChange={(e) => setAdmission(e.target.value)} className={inputClass} />
                </Field>
                <Field id="total" label="Amount to be paid">
                  <output id="total" className={`${inputClass} flex items-center text-base font-bold tabular-nums`}>{formatMoneyMinor(total, plan?.currency ?? currency)}</output>
                </Field>
                <Field id="joined" label="Member joining from" required>
                  <input id="joined" type="date" required value={joined} onChange={(e) => setJoinedOn(e.target.value)} className={inputClass} />
                </Field>
                <Field id="expires" label="Expire on" required hint="Fees are still charged for each period of the membership.">
                  <input id="expires" type="date" required min={joined} value={expires} onChange={(e) => setExpiresOn(e.target.value)} className={inputClass} />
                </Field>
              </Section>
            </>
          ) : null}

          <Section title="Anything else">
            <Field id="notes" label="Remark" className="sm:col-span-2">
              <textarea id="notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Health issues, hearing difficulty or anything else to know" className={`${inputClass} py-2`} />
            </Field>
          </Section>

          {!demo && user?.role === "owner" && (hasPhoneConflict || allowDuplicatePhone) ? (
            <div className="space-y-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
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

          <NewStudentOptions value={choices} onChange={setChoices} skipGroupId={batch?.id} />

          {error ? (
            <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs font-medium text-[var(--color-danger-text)]">
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" allowOffline onClick={() => (onCancel ? onCancel() : router.push("/members"))}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Creating..." : "Create student"}
            </Button>
          </div>
        </form>
      </Card>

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
            : "space-y-3"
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
                    : "Start typing a student name, phone, or email above to screen existing profiles."}
              </p>
            </div>
          </div>
          {checkingDupes ? (
            <span className="text-xs font-medium text-[var(--color-text-secondary)]">Checking branch records…</span>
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
                  <span>No duplicate found</span>
                </>
              )}
            </span>
          ) : null}
        </div>

        {hasAnyDraftInput ? (
          matches.length > 0 ? (
            <div className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)]">
              {matches.map((match) => (
                <div
                  key={match.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--color-text-primary)]">
                        {match.displayName}
                      </span>
                      <span className="font-mono text-xs text-[var(--color-text-secondary)]">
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
                </div>
              ))}
            </div>
          ) : !checkingDupes ? (
            <p className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3.5 py-2.5 text-xs text-[var(--color-text-secondary)]">
              No existing students matched <strong>{typedFullName || typedPhone || typedEmail}</strong>. You can safely register this student.
            </p>
          ) : null
        ) : null}
      </Card>
    </div>
  );
}
