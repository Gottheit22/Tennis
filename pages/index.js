import { useEffect, useState, useCallback } from "react";
import { supabase } from "../lib/supabaseClient";
import { LOGO_DATA_URL } from "../lib/logo";
import { JULIAN_LOGO_DATA_URL } from "../lib/logo-julian";

const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const HOURLY_RATE = 36; // Standard-Stundensatz, falls für einen Nutzer nichts anderes hinterlegt ist
const DEFAULT_LAYOUT = "letter"; // "letter" (Brief-Format) oder "table" (Tabellen-Format)

// Fest im Code hinterlegte, nicht veränderbare Einstellungen pro Nutzer (Coach).
// Schlüssel = Supabase-Nutzer-ID (Authentication → Users → UID).
const OWNER_SETTINGS = {
  "92dbf063-ac9f-4e3b-854a-e67763d76234": { hourlyRate: 36, layout: "letter", logo: LOGO_DATA_URL, logoAspect: 233 / 700 }, // du (r.mischler22)
  "f923a209-ae8b-4e8d-a24c-05c709ea0724": { hourlyRate: 30, layout: "table", logo: JULIAN_LOGO_DATA_URL, logoAspect: 466 / 700 }, // Julian
};
function ownerSettings(ownerId) {
  return OWNER_SETTINGS[ownerId] || { hourlyRate: HOURLY_RATE, layout: DEFAULT_LAYOUT, logo: LOGO_DATA_URL, logoAspect: 249 / 500 };
}

const fmtEUR = (n) => (n || 0).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const isoDate = (d) => {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};
function groupLabel(g) {
  if (g.one_off_date) {
    const [y, m, day] = g.one_off_date.split("-");
    return `${g.name} — ${day}.${m}.${y}, ${g.time}`;
  }
  return `${g.name} — ${WEEKDAYS[g.weekday]} ${g.time}${g.season ? ` · ${g.season}` : ""}`;
}

// ---- Saisons: Sommer 01.05.–30.09., Winter 01.10.–30.04. (fest) ----
function seasonOf(iso) {
  const [y, m] = iso.split("-").map(Number);
  if (m >= 5 && m <= 9) return { name: `Sommer ${y}`, from: `${y}-05-01`, to: `${y}-09-30` };
  const wy = m >= 10 ? y : y - 1;
  return { name: `Winter ${wy}/${String(wy + 1).slice(2)}`, from: `${wy}-10-01`, to: `${wy + 1}-04-30` };
}
function nextSeasonOf(season) {
  const [y, m, d] = season.to.split("-").map(Number);
  return seasonOf(isoDate(new Date(y, m - 1, d + 1)));
}
// Eine Gruppe ist archiviert, wenn ihr Gültigkeitsende in der Vergangenheit liegt.
function isArchived(g, todayIso) {
  return !!g.valid_until && g.valid_until < todayIso;
}

// Prüft, ob ein Schüler an einem bestimmten Datum innerhalb eines erfassten
// Verletzungszeitraums war (until = null bedeutet: bis heute andauernd).
function isInjuredOn(student, dateIso) {
  return (student.injuries || []).some((p) => dateIso >= p.from && (!p.until || dateIso <= p.until));
}
function currentInjuryPeriod(student) {
  const injuries = student.injuries || [];
  const last = injuries[injuries.length - 1];
  return last && !last.until ? last : null;
}

// Erzeugt clientseitig eine garantiert eindeutige ID, damit eine Rechnung nie ohne
// (oder mit doppelter) ID im lokalen Zustand landet, selbst wenn der Speichervorgang
// beim Zurücklesen aus der Datenbank einmal ins Leere läuft.
function newUuid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// Offizielle bayerische Schulferien (Kultusministerium). Muss jährlich ergänzt werden,
// sobald neue Termine veröffentlicht sind: https://www.km.bayern.de/termine/ferien-und-feiertage
const BAVARIAN_HOLIDAYS = [
  ["2026-02-16", "2026-02-20"], // Faschingsferien 2026
  ["2026-03-30", "2026-04-10"], // Osterferien 2026
  ["2026-05-26", "2026-06-05"], // Pfingstferien 2026
  ["2026-08-01", "2026-09-14"], // Sommerferien 2026
  ["2026-11-02", "2026-11-06"], // Herbstferien 2026
  ["2026-12-24", "2027-01-08"], // Weihnachtsferien 2026/2027
  ["2027-02-08", "2027-02-12"], // Faschingsferien 2027
  ["2027-03-22", "2027-04-02"], // Osterferien 2027
  ["2027-05-18", "2027-05-28"], // Pfingstferien 2027
  ["2027-08-02", "2027-09-13"], // Sommerferien 2027
  ["2027-11-02", "2027-11-05"], // Herbstferien 2027
  ["2027-12-24", "2028-01-07"], // Weihnachtsferien 2027/2028
  ["2028-02-28", "2028-03-03"], // Faschingsferien 2028
  ["2028-04-10", "2028-04-21"], // Osterferien 2028
  ["2028-06-06", "2028-06-16"], // Pfingstferien 2028
  ["2028-07-31", "2028-09-11"], // Sommerferien 2028
  ["2028-10-30", "2028-11-03"], // Herbstferien 2028
  ["2028-12-23", "2029-01-05"], // Weihnachtsferien 2028/2029
  ["2029-02-12", "2029-02-16"], // Faschingsferien 2029
  ["2029-03-26", "2029-04-06"], // Osterferien 2029
  ["2029-05-22", "2029-06-01"], // Pfingstferien 2029
  ["2029-07-30", "2029-09-10"], // Sommerferien 2029
  ["2029-10-29", "2029-11-02"], // Herbstferien 2029
  ["2029-12-24", "2030-01-04"], // Weihnachtsferien 2029/2030
  ["2030-03-04", "2030-03-08"], // Faschingsferien 2030
  ["2030-04-15", "2030-04-26"], // Osterferien 2030
  ["2030-06-11", "2030-06-21"], // Pfingstferien 2030
  ["2030-07-29", "2030-09-09"], // Sommerferien 2030
];
// Bis zu diesem Datum sind die Ferientermine hinterlegt (Quelle: Bayerisches Kultusministerium,
// Ferienordnung 2024/25–2029/30). Danach muss die Liste oben ergänzt werden.
const HOLIDAYS_COVERED_UNTIL = "2030-09-09";
function isBavarianHoliday(dateIso) {
  return BAVARIAN_HOLIDAYS.some(([start, end]) => dateIso >= start && dateIso <= end);
}

function datesForMonth(year, monthIdx, weekday) {
  const dates = [];
  const d = new Date(year, monthIdx, 1);
  while (d.getMonth() === monthIdx) {
    const jsWd = (d.getDay() + 6) % 7;
    if (jsWd === weekday) dates.push(new Date(d));
    d.setDate(d.getDate() + 1);
  }
  return dates;
}

// Trainingstermine einer Gruppe in einem bestimmten Monat: bei wöchentlichen Gruppen
// alle passenden Wochentage, bei einmaligen Trainings (Schnuppertraining) nur der eine
// festgelegte Termin, sofern er in den abgefragten Monat fällt. Zusätzlich werden frei
// hinzugefügte Extra-Termine (z. B. ein weiteres Einzeltraining an einem anderen Tag)
// ergänzt, sofern sie in den abgefragten Monat fallen.
function sessionDates(group, year, monthIdx) {
  const base = [];
  if (group.one_off_date) {
    const [y, m, day] = group.one_off_date.split("-").map(Number);
    if (y === year && m - 1 === monthIdx) base.push(new Date(year, monthIdx, day));
  } else {
    base.push(...datesForMonth(year, monthIdx, group.weekday).filter((d) => {
      const iso = isoDate(d);
      return (!group.valid_from || iso >= group.valid_from) && (!group.valid_until || iso <= group.valid_until);
    }));
  }
  const seen = new Set(base.map((d) => isoDate(d)));
  (group.extra_dates || []).forEach((dateIso) => {
    const [y, m, day] = dateIso.split("-").map(Number);
    if (y === year && m - 1 === monthIdx && !seen.has(dateIso)) {
      base.push(new Date(year, monthIdx, day));
      seen.add(dateIso);
    }
  });
  base.sort((a, b) => a - b);
  return base;
}

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = wird geladen, null = ausgeloggt
  const [profile, setProfile] = useState(null);
  const [allProfiles, setAllProfiles] = useState([]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, sess) => setSession(sess));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setProfile(null); return; }
    (async () => {
      const { data } = await supabase.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
      setProfile(data || { id: session.user.id, email: session.user.email, is_admin: false });
      if (data?.is_admin) {
        const { data: all } = await supabase.from("profiles").select("*").order("email");
        setAllProfiles(all || []);
      } else {
        setAllProfiles([]);
      }
    })();
  }, [session]);

  if (session === undefined) return <div className="wrap"><div className="empty">Lade …</div></div>;
  if (!session) return <Login />;
  if (!profile) return <div className="wrap"><div className="empty">Lade Profil …</div></div>;

  return <Dashboard session={session} profile={profile} allProfiles={allProfiles} />;
}

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setError(""); setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError(error.message);
    setLoading(false);
  };

  return (
    <div className="wrap">
      <Header />
      <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Anmelden</div>
      <div className="card col">
        <input placeholder="E-Mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="Passwort" type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
        {error && <div className="tag" style={{ color: "var(--clay)" }}>⚠ {error}</div>}
        <button className="btn-primary" disabled={loading || !email || !password} onClick={submit}>
          Anmelden
        </button>
      </div>
    </div>
  );
}

function Dashboard({ session, profile, allProfiles }) {
  const [viewOwnerId, setViewOwnerId] = useState(session.user.id);
  const writeOwnerId = viewOwnerId === "all" ? session.user.id : viewOwnerId;
  const ownerFilter = (query) => (viewOwnerId === "all" ? query : query.eq("owner_id", viewOwnerId));

  const [tab, setTab] = useState("training");
  const [ready, setReady] = useState(false);
  const [students, setStudents] = useState([]);
  const [groups, setGroups] = useState([]);
  const [attendance, setAttendance] = useState({}); // key: groupId__date -> {id, cancelled, present}
  const [invoices, setInvoices] = useState([]);
  const [biller, setBiller] = useState({ name: "", address: "", paymentInfo: "", logoDataUrl: "" });

  const [showPastSeasons, setShowPastSeasons] = useState(false);
  const [trainingGroupId, setTrainingGroupId] = useState(null);
  const [trainingYear, setTrainingYear] = useState(new Date().getFullYear());
  const [trainingMonth, setTrainingMonth] = useState(new Date().getMonth());

  const [invoiceGroupId, setInvoiceGroupId] = useState(null);
  const [invoiceFromYear, setInvoiceFromYear] = useState(new Date().getFullYear());
  const [invoiceFromMonth, setInvoiceFromMonth] = useState(new Date().getMonth());
  const [invoiceToYear, setInvoiceToYear] = useState(new Date().getFullYear());
  const [invoiceToMonth, setInvoiceToMonth] = useState(new Date().getMonth());
  const [currentInvoice, setCurrentInvoice] = useState(null);
  const [invoiceError, setInvoiceError] = useState(null);

  const loadAll = useCallback(async () => {
    setReady(false);
    const [g, s, sg, a, inv, b] = await Promise.all([
      ownerFilter(supabase.from("groups").select("*")).order("name"),
      ownerFilter(supabase.from("students").select("*")).order("name"),
      ownerFilter(supabase.from("student_groups").select("*")),
      ownerFilter(supabase.from("attendance").select("*")),
      ownerFilter(supabase.from("invoices").select("*")).order("generated_at", { ascending: false }),
      supabase.from("biller").select("*").eq("owner_id", writeOwnerId).maybeSingle(),
    ]);
    setGroups(g.data || []);
    const groupIdsByStudent = {};
    (sg.data || []).forEach((row) => {
      (groupIdsByStudent[row.student_id] ||= []).push(row.group_id);
    });
    setStudents((s.data || []).map((st) => ({ ...st, group_ids: groupIdsByStudent[st.id] || [] })));
    const attMap = {};
    (a.data || []).forEach((row) => {
      attMap[`${row.group_id}__${row.date}`] = row;
    });
    setAttendance(attMap);
    setInvoices(inv.data || []);
    if (b.data) setBiller({ name: b.data.name || "", address: b.data.address || "", paymentInfo: b.data.payment_info || "", logoDataUrl: b.data.logo_data_url || "" });
    else setBiller({ name: "", address: "", paymentInfo: "", logoDataUrl: "" });
    setReady(true);
  }, [viewOwnerId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { loadAll(); }, [loadAll]);
  useEffect(() => {
    const first = groups.find((g) => !isArchived(g, isoDate(new Date()))) || groups[0];
    if (!trainingGroupId && first) setTrainingGroupId(first.id);
    if (!invoiceGroupId && first) setInvoiceGroupId(first.id);
  }, [groups]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Schüler ----
  const addStudent = async (name, groupIds, isSchoolchild) => {
    if (!name.trim()) return;
    const { data } = await supabase.from("students").insert({ name: name.trim(), is_schoolchild: isSchoolchild, owner_id: writeOwnerId }).select();
    const student = data && data[0];
    if (!student) return;
    if (groupIds.length > 0) {
      await supabase.from("student_groups").upsert(groupIds.map((gid) => ({ student_id: student.id, group_id: gid, owner_id: writeOwnerId })), { onConflict: "student_id,group_id", ignoreDuplicates: true });
    }
    setStudents((prev) => [...prev, { ...student, group_ids: groupIds, injuries: [] }].sort((x, y) => x.name.localeCompare(y.name)));
  };
  const delStudent = async (id) => {
    await supabase.from("students").delete().eq("id", id);
    setStudents((prev) => prev.filter((s) => s.id !== id));
  };
  const updateStudent = async (id, { name, is_schoolchild, groupIds: shownGroupIds }) => {
    // Mitgliedschaften in archivierten Gruppen bleiben erhalten (Rechnungen früherer Saisons)
    const todayIso = isoDate(new Date());
    const oldStudent = students.find((x) => x.id === id);
    const archivedKeep = ((oldStudent && oldStudent.group_ids) || []).filter((gid) => { const g = groups.find((x) => x.id === gid); return g && isArchived(g, todayIso); });
    const groupIds = [...new Set([...shownGroupIds, ...archivedKeep])];
    const { data } = await supabase.from("students").update({ name, is_schoolchild }).eq("id", id).select().maybeSingle();
    await supabase.from("student_groups").delete().eq("student_id", id);
    if (groupIds.length > 0) {
      await supabase.from("student_groups").upsert(groupIds.map((gid) => ({ student_id: id, group_id: gid, owner_id: writeOwnerId })), { onConflict: "student_id,group_id", ignoreDuplicates: true });
    }
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, ...(data || { name, is_schoolchild }), group_ids: groupIds } : s)).sort((x, y) => x.name.localeCompare(y.name)));
  };
  const startInjury = async (id, fromDate) => {
    const student = students.find((s) => s.id === id);
    if (!student) return;
    const injuries = [...(student.injuries || []), { from: fromDate, until: null }];
    const { data } = await supabase.from("students").update({ injuries }).eq("id", id).select().maybeSingle();
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, ...(data || { injuries }) } : s)));
  };
  const endInjury = async (id, untilDate) => {
    const student = students.find((s) => s.id === id);
    if (!student) return;
    const injuries = (student.injuries || []).map((p, idx, arr) => (idx === arr.length - 1 && !p.until ? { ...p, until: untilDate } : p));
    const { data } = await supabase.from("students").update({ injuries }).eq("id", id).select().maybeSingle();
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, ...(data || { injuries }) } : s)));
  };
  const removeInjury = async (id, index) => {
    const student = students.find((s) => s.id === id);
    if (!student) return;
    const injuries = (student.injuries || []).filter((_, idx) => idx !== index);
    const { data } = await supabase.from("students").update({ injuries }).eq("id", id).select().maybeSingle();
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, ...(data || { injuries }) } : s)));
  };

  // ---- Gruppen ----
  const addGroup = async (name, weekday, time, duration, oneOffDate, isIndividual, season) => {
    if (!name.trim()) return null;
    const row = { name: name.trim(), weekday: oneOffDate ? null : weekday, time, duration, one_off_date: oneOffDate || null, owner_id: writeOwnerId, is_individual: !!isIndividual };
    if (season) { row.season = season.name; row.valid_from = season.from; row.valid_until = season.to; }
    const { data, error } = await supabase.from("groups").insert(row).select();
    if (error) { alert("Gruppe konnte nicht gespeichert werden: " + error.message); return null; }
    if (data) {
      setGroups((prev) => [...prev, ...data].sort((x, y) => x.name.localeCompare(y.name)));
      return data[0];
    }
    return null;
  };
  const updateGroup = async (id, fields) => {
    const { data, error } = await supabase.from("groups").update(fields).eq("id", id).select().maybeSingle();
    if (error) { alert("Konnte nicht gespeichert werden: " + error.message); return; }
    setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, ...(data || fields) } : g)).sort((x, y) => x.name.localeCompare(y.name)));
  };
  // Kopiert alle Gruppen der letzten Saison (inkl. Mitglieder) in die nächste Saison.
  const startSeason = async (sourceGroups, target) => {
    const newGroups = [];
    for (const g of sourceGroups) {
      const { data, error } = await supabase.from("groups").insert({ name: g.name, weekday: g.weekday, time: g.time, duration: g.duration, one_off_date: null, owner_id: g.owner_id, is_individual: false, season: target.name, valid_from: target.from, valid_until: target.to }).select();
      if (error || !data) { alert("Fehler beim Kopieren: " + (error ? error.message : "unbekannt")); return; }
      newGroups.push({ src: g, copy: data[0] });
    }
    const links = [];
    newGroups.forEach(({ src, copy }) => {
      students.filter((st) => (st.group_ids || []).includes(src.id)).forEach((st) => links.push({ student_id: st.id, group_id: copy.id, owner_id: src.owner_id }));
    });
    if (links.length > 0) await supabase.from("student_groups").upsert(links, { onConflict: "student_id,group_id", ignoreDuplicates: true });
    setGroups((prev) => [...prev, ...newGroups.map((n) => n.copy)].sort((x, y) => x.name.localeCompare(y.name)));
    setStudents((prev) => prev.map((st) => {
      const add = newGroups.filter(({ src }) => (st.group_ids || []).includes(src.id)).map(({ copy }) => copy.id);
      return add.length ? { ...st, group_ids: [...(st.group_ids || []), ...add] } : st;
    }));
  };
  const delGroup = async (id) => {
    await supabase.from("groups").delete().eq("id", id);
    setGroups((prev) => prev.filter((g) => g.id !== id));
  };
  const addExtraDate = async (groupId, dateIso, duration) => {
    const group = groups.find((g) => g.id === groupId);
    if (!group || !dateIso) return;
    const extraDates = [...new Set([...(group.extra_dates || []), dateIso])].sort();
    const { data } = await supabase.from("groups").update({ extra_dates: extraDates }).eq("id", groupId).select().maybeSingle();
    setGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, ...(data || { extra_dates: extraDates }) } : g)));
    if (duration && Number(duration) !== group.duration) {
      upsertAttendance(groupId, dateIso, { duration: Number(duration) });
    }
  };
  const removeExtraDate = async (groupId, dateIso) => {
    const group = groups.find((g) => g.id === groupId);
    if (!group) return;
    const extraDates = (group.extra_dates || []).filter((d) => d !== dateIso);
    const { data } = await supabase.from("groups").update({ extra_dates: extraDates }).eq("id", groupId).select().maybeSingle();
    setGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, ...(data || { extra_dates: extraDates }) } : g)));
  };

  // ---- Training / Anwesenheit ----
  const upsertAttendance = async (groupId, dateIso, patch) => {
    const key = `${groupId}__${dateIso}`;
    const existing = attendance[key] || { cancelled: false, present: {}, moved_to: null, duration: null, extra_participants: [] };
    const next = { ...existing, ...patch };
    const { data } = await supabase
      .from("attendance")
      .upsert({ id: existing.id, group_id: groupId, date: dateIso, cancelled: next.cancelled, present: next.present, moved_to: next.moved_to || null, duration: next.duration || null, extra_participants: next.extra_participants || [], owner_id: writeOwnerId }, { onConflict: "group_id,date" })
      .select()
      .maybeSingle();
    setAttendance((prev) => ({ ...prev, [key]: data || { ...next, group_id: groupId, date: dateIso } }));
  };
  const toggleCancelled = (groupId, dateIso) => {
    const entry = attendance[`${groupId}__${dateIso}`] || { cancelled: false, present: {} };
    upsertAttendance(groupId, dateIso, { cancelled: !entry.cancelled });
  };
  const togglePresent = (groupId, dateIso, studentId) => {
    const entry = attendance[`${groupId}__${dateIso}`] || { cancelled: false, present: {} };
    const present = { ...entry.present, [studentId]: !entry.present[studentId] };
    upsertAttendance(groupId, dateIso, { present });
  };
  const setMovedDate = (groupId, dateIso, movedToIso) => {
    upsertAttendance(groupId, dateIso, { moved_to: movedToIso || null });
  };
  const setTrainingDuration = (groupId, dateIso, minutes) => {
    upsertAttendance(groupId, dateIso, { duration: minutes || null });
  };
  const addExtraParticipant = (groupId, dateIso, studentId) => {
    const entry = attendance[`${groupId}__${dateIso}`] || { cancelled: false, present: {}, extra_participants: [] };
    const extra = [...new Set([...(entry.extra_participants || []), studentId])];
    upsertAttendance(groupId, dateIso, { extra_participants: extra });
  };
  const removeExtraParticipant = (groupId, dateIso, studentId) => {
    const entry = attendance[`${groupId}__${dateIso}`] || { cancelled: false, present: {}, extra_participants: [] };
    const extra = (entry.extra_participants || []).filter((id) => id !== studentId);
    upsertAttendance(groupId, dateIso, { extra_participants: extra });
  };

  // ---- Rechnung ----
  const saveBiller = async (name, address, paymentInfo, logoDataUrl) => {
    setBiller((prev) => ({ ...prev, name, address, paymentInfo, ...(logoDataUrl !== undefined ? { logoDataUrl } : {}) }));
    const fields = { name, address, payment_info: paymentInfo };
    if (logoDataUrl !== undefined) fields.logo_data_url = logoDataUrl;
    const { data: updated, error: updateError } = await supabase.from("biller").update(fields).eq("owner_id", writeOwnerId).select();
    if (!updateError && (!updated || updated.length === 0)) {
      await supabase.from("biller").insert({ owner_id: writeOwnerId, ...fields });
    }
  };

  const generateInvoice = async (groupId, fromYear, fromMonthIdx, toYear, toMonthIdx) => {
    const group = groups.find((g) => g.id === groupId);
    if (!group) return;
    const groupStudents = students.filter((s) => (s.group_ids || []).includes(groupId));
    const originalGroupSize = groupStudents.length;

    if (`${toYear}-${String(toMonthIdx + 1).padStart(2, "0")}-01` > HOLIDAYS_COVERED_UNTIL) {
      alert("Achtung: Für diesen Zeitraum sind keine Schulferien hinterlegt. Die Ferienregelung wird nicht angewendet – bitte die Ferientermine im Code ergänzen.");
    }

    // Alle Monate im gewählten Zeitraum (inklusive) durchlaufen.
    const monthList = [];
    let cy = fromYear, cm = fromMonthIdx;
    while (cy < toYear || (cy === toYear && cm <= toMonthIdx)) {
      monthList.push({ year: cy, monthIdx: cm });
      cm++; if (cm > 11) { cm = 0; cy++; }
      if (monthList.length > 24) break; // Sicherheitsnetz
    }
    const monthKeySet = new Set(monthList.map(({ year, monthIdx }) => `${year}-${monthIdx}`));
    const monthKeyOf = (dateIso) => {
      const [y, m] = dateIso.split("-").map(Number);
      return `${y}-${m - 1}`;
    };

    const charges = {}; // id -> [amount, ...]
    const chargeNames = {}; // id -> Name (auch für Gastspieler, die nicht fest in der Gruppe sind)
    const addCharge = (student, amount) => {
      if (!charges[student.id]) charges[student.id] = [];
      charges[student.id].push(amount);
      chargeNames[student.id] = student.name;
    };
    groupStudents.forEach((s) => { charges[s.id] = []; chargeNames[s.id] = s.name; });
    const dateEntries = [];
    let heldCount = 0;
    const injuredNamesAffected = new Set();

    // Sitzungen sammeln: nach dem tatsächlichen (ggf. verschobenen) Datum zählen,
    // nicht nach dem ursprünglich generierten Wochentags-Datum.
    const sessions = [];
    monthList.forEach(({ year, monthIdx }) => {
      sessionDates(group, year, monthIdx).forEach((d) => {
        const originalDateIso = isoDate(d);
        const entry = attendance[`${groupId}__${originalDateIso}`] || { cancelled: false, present: {}, moved_to: null, duration: null };
        if (entry.cancelled) return;
        const effectiveIso = entry.moved_to || originalDateIso;
        if (!monthKeySet.has(monthKeyOf(effectiveIso))) return; // aus dem Zeitraum herausverschoben
        sessions.push({ originalDateIso, entry, effectiveIso });
      });
    });
    // Zusätzlich: Sitzungen, die aus einem Monat AUSSERHALB des gewählten Zeitraums
    // in den Zeitraum hinein verschoben wurden.
    Object.entries(attendance).forEach(([key, entry]) => {
      if (!key.startsWith(`${groupId}__`)) return;
      if (!entry || !entry.moved_to || entry.cancelled) return;
      const originalDateIso = key.slice(`${groupId}__`.length);
      if (monthKeySet.has(monthKeyOf(originalDateIso))) return; // schon oben verarbeitet
      if (!monthKeySet.has(monthKeyOf(entry.moved_to))) return; // nicht in diesen Zeitraum verschoben
      sessions.push({ originalDateIso, entry, effectiveIso: entry.moved_to });
    });

    sessions.forEach(({ originalDateIso, entry, effectiveIso }) => {
      const holiday = isBavarianHoliday(effectiveIso);
      const effectiveDuration = entry.duration || group.duration;
      const slotCost = ownerSettings(writeOwnerId).hourlyRate * (effectiveDuration / 60);
      let note = "";
      const sessionParticipants = []; // [{name, amount}] — für das Tabellen-Layout
      // Gastspieler, die manuell nur für diesen einen Termin hinzugefügt wurden.
      const extraStudents = (entry.extra_participants || [])
        .map((id) => students.find((s) => s.id === id))
        .filter(Boolean);

      if (holiday) {
        // An Ferienterminen spielt eine Verletzung keine Rolle: Schulkinder zahlen ohnehin
        // nur, wenn sie tatsächlich anwesend waren; Nicht-Schulkinder zahlen wie gewohnt
        // pauschal weiter — die Verletzung wird hier bewusst nicht berücksichtigt.
        const holidaySchoolchildCount = groupStudents.filter((s) => s.is_schoolchild).length;
        const flatShare = originalGroupSize > 0 ? slotCost / originalGroupSize : 0;
        groupStudents.filter((s) => !s.is_schoolchild).forEach((s) => { addCharge(s, flatShare); sessionParticipants.push({ name: s.name, amount: flatShare }); });
        const attendingSchoolchildren = groupStudents.filter((s) => s.is_schoolchild && entry.present[s.id]);
        const attendingPayers = [...attendingSchoolchildren, ...extraStudents];
        if (attendingPayers.length > 0) {
          const share = slotCost / attendingPayers.length;
          attendingPayers.forEach((s) => { addCharge(s, share); sessionParticipants.push({ name: s.name, amount: share }); });
        }
        if (holidaySchoolchildCount > 0 || extraStudents.length > 0) {
          note = attendingPayers.length > 0 ? attendingPayers.map((s) => s.name).join(", ") : "niemand von den Schulkindern";
        }
      } else {
        // An regulären Terminen prüfen, wer an genau diesem Tag verletzt war, und
        // Gastspieler für diesen Termin mit einbeziehen.
        const sessionStudents = [...groupStudents.filter((s) => !isInjuredOn(s, effectiveIso)), ...extraStudents];
        groupStudents.filter((s) => isInjuredOn(s, effectiveIso)).forEach((s) => injuredNamesAffected.add(s.name));
        const sessionCount = sessionStudents.length;
        const flatShare = sessionCount > 0 ? slotCost / sessionCount : 0;
        sessionStudents.forEach((s) => { addCharge(s, flatShare); sessionParticipants.push({ name: s.name, amount: flatShare }); });
      }
      heldCount++;
      let durationNote = "";
      if (entry.duration && entry.duration !== group.duration) {
        durationNote = `${entry.duration} Min`;
        note = note ? `${note}; ${durationNote}` : durationNote;
      }
      const [ey, em] = effectiveIso.split("-").map(Number);
      dateEntries.push({ dateIso: effectiveIso, holiday, note, durationNote, monthIdx: em - 1, year: ey, movedFromIso: entry.moved_to ? originalDateIso : null, participants: sessionParticipants });
    });
    dateEntries.sort((a, b) => a.dateIso.localeCompare(b.dateIso));

    // Feste Gruppenmitglieder zuerst, danach eventuelle Gastspieler mit Kosten.
    const guestIds = Object.keys(charges).filter((id) => !groupStudents.some((s) => s.id === id));
    const allIdsForOutput = [...groupStudents.map((s) => s.id), ...guestIds];
    const studentsOut = allIdsForOutput.map((id) => {
      const amounts = charges[id] || [];
      const total = amounts.reduce((sum, a) => sum + a, 0);
      const order = [];
      const counts = new Map();
      amounts.forEach((a) => {
        const key = Math.round(a * 100);
        if (!counts.has(key)) { counts.set(key, 0); order.push(key); }
        counts.set(key, counts.get(key) + 1);
      });
      const formula = order.map((key) => {
        const amount = key / 100;
        const count = counts.get(key);
        return count > 1 ? `${fmtEUR(amount)} × ${count}` : fmtEUR(amount);
      }).join(" + ");
      return { id, name: chargeNames[id], total, formula: formula || fmtEUR(0), count: amounts.length };
    });
    const total = studentsOut.reduce((sum, s) => sum + s.total, 0);
    // Hinweiszeilen, falls während des Zeitraums jemand verletzt war und sich dadurch
    // die Kostenteilung für die betroffenen Termine geändert hat.
    const injuryNotes = [...injuredNamesAffected].map((name) =>
      `Da sich ${name} verletzt hat, werden die Kosten für die Dauer der Verletzung nur durch ${originalGroupSize - 1} geteilt.`
    );

    // Alle bestehenden Rechnungen dieser Gruppe, die sich mit dem gewählten Zeitraum
    // überschneiden (auch teilweise) — die werden durch die frisch berechnete Rechnung
    // ersetzt, damit nichts doppelt gezählt wird.
    const overlapping = invoices.filter((i) => i.group_id === groupId && invoiceOverlapsRange(i, fromYear, fromMonthIdx, toYear, toMonthIdx));
    // Bezahlt-Status pro Schüler aus allen betroffenen alten Rechnungen übernehmen.
    const oldPaidById = {};
    overlapping.forEach((inv) => (inv.students || []).forEach((s) => { if (s.paid) oldPaidById[s.id] = true; }));
    const studentsOutWithPaid = studentsOut.map((s) => (oldPaidById[s.id] ? { ...s, paid: true } : s));

    const record = {
      id: newUuid(),
      owner_id: writeOwnerId,
      group_id: groupId,
      group_name: group.name,
      year: fromYear,
      month_idx: fromMonthIdx,
      to_year: toYear,
      to_month_idx: toMonthIdx,
      held_count: heldCount,
      student_count: originalGroupSize,
      is_individual: !!group.is_individual,
      injury_notes: injuryNotes,
      total,
      students: studentsOutWithPaid,
      dates: dateEntries,
      generated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase.from("invoices").insert(record).select().maybeSingle();
    if (error) {
      console.error("Rechnung speichern fehlgeschlagen:", error);
      setInvoiceError(`Speichern fehlgeschlagen: ${error.message}`);
      return;
    }
    setInvoiceError(null);
    if (overlapping.length > 0) {
      await supabase.from("invoices").delete().in("id", overlapping.map((i) => i.id));
    }
    const invoice = data || record;
    const overlappingIds = new Set(overlapping.map((i) => i.id));
    setInvoices((prev) => [invoice, ...prev.filter((i) => !overlappingIds.has(i.id))]);
    setCurrentInvoice(invoice);
    downloadInvoicePdf(invoice, biller);
  };

  const togglePaid = async (invoiceId, lineIndex, paid) => {
    const invoice = invoices.find((i) => i.id === invoiceId);
    if (!invoice) return;
    const updatedStudents = (invoice.students || []).map((s, idx) => (idx === lineIndex ? { ...s, paid } : s));
    await supabase.from("invoices").update({ students: updatedStudents }).eq("id", invoiceId);
    setInvoices((prev) => prev.map((i) => (i.id === invoiceId ? { ...i, students: updatedStudents } : i)));
    setCurrentInvoice((prev) => (prev && prev.id === invoiceId ? { ...prev, students: updatedStudents } : prev));
  };

  const deleteInvoice = async (invoiceId) => {
    await supabase.from("invoices").delete().eq("id", invoiceId);
    setInvoices((prev) => prev.filter((i) => i.id !== invoiceId));
    setCurrentInvoice((prev) => (prev && prev.id === invoiceId ? null : prev));
  };

  const todayIso = isoDate(new Date());
  const activeGroups = groups.filter((g) => !isArchived(g, todayIso));

  if (!ready) return <div className="wrap"><Header profile={profile} allProfiles={allProfiles} viewOwnerId={viewOwnerId} setViewOwnerId={setViewOwnerId} /><div className="empty">Lade Daten …</div></div>;

  return (
    <div className="wrap">
      <Header profile={profile} allProfiles={allProfiles} viewOwnerId={viewOwnerId} setViewOwnerId={setViewOwnerId} />
      {tab === "training" && (
        <TrainingTab
          groups={showPastSeasons ? groups : activeGroups} students={students} attendance={attendance}
          showPast={showPastSeasons} setShowPast={setShowPastSeasons}
          groupId={trainingGroupId} setGroupId={setTrainingGroupId}
          year={trainingYear} monthIdx={trainingMonth}
          setYear={setTrainingYear} setMonthIdx={setTrainingMonth}
          onToggleCancel={toggleCancelled} onTogglePresent={togglePresent} onSetMovedDate={setMovedDate} onSetDuration={setTrainingDuration} onAddExtraParticipant={addExtraParticipant} onRemoveExtraParticipant={removeExtraParticipant}
        />
      )}
      {tab === "schueler" && (
        <StudentsTab students={students} groups={activeGroups} onAdd={addStudent} onDelete={delStudent} onUpdate={updateStudent} onStartInjury={startInjury} onEndInjury={endInjury} onRemoveInjury={removeInjury} onAddGroup={addGroup} />
      )}
      {tab === "gruppen" && (
        <GroupsTab groups={groups} students={students} onAdd={addGroup} onUpdate={updateGroup} onStartSeason={startSeason} onDelete={delGroup} onAddExtraDate={addExtraDate} onRemoveExtraDate={removeExtraDate} />
      )}
      {tab === "rechnungen" && (
        <InvoicesTab
          groups={groups} biller={biller} onSaveBiller={saveBiller}
          groupId={invoiceGroupId} setGroupId={setInvoiceGroupId}
          fromYear={invoiceFromYear} fromMonthIdx={invoiceFromMonth}
          toYear={invoiceToYear} toMonthIdx={invoiceToMonth}
          setFromYear={setInvoiceFromYear} setFromMonthIdx={setInvoiceFromMonth}
          setToYear={setInvoiceToYear} setToMonthIdx={setInvoiceToMonth}
          onGenerate={generateInvoice}
          current={currentInvoice} setCurrent={setCurrentInvoice}
          invoices={invoices}
          onTogglePaid={togglePaid}
          onDeleteInvoice={deleteInvoice}
          errorMessage={invoiceError}
        />
      )}
      {tab === "offen" && <OpenPaymentsTab invoices={invoices} onTogglePaid={togglePaid} />}
      <Nav tab={tab} setTab={setTab} />
    </div>
  );
}

function Header({ profile, allProfiles, viewOwnerId, setViewOwnerId }) {
  return (
    <div>
      <div className="header" style={{ justifyContent: "space-between" }}>
        <div className="row" style={{ gap: 12 }}>
          <div className="logo">●</div>
          <div>
            <div className="disp" style={{ fontSize: 20, fontWeight: 600, lineHeight: 1 }}>AUFSCHLAG</div>
            <div className="tag" style={{ marginTop: 4 }}>Training &amp; Abrechnung</div>
          </div>
        </div>
        <button className="icon-btn" style={{ color: "var(--chalk-dim)", fontSize: 11 }} onClick={() => supabase.auth.signOut()}>Abmelden</button>
      </div>
      {profile?.is_admin && allProfiles.length > 0 && (
        <select value={viewOwnerId} onChange={(e) => setViewOwnerId(e.target.value)} style={{ marginBottom: 16 }}>
          {allProfiles.map((p) => (
            <option key={p.id} value={p.id}>{p.id === profile.id ? `Meine Daten (${p.email})` : (p.name || p.email)}</option>
          ))}
          <option value="all">Alle Coaches (Admin-Ansicht)</option>
        </select>
      )}
    </div>
  );
}

function Nav({ tab, setTab }) {
  const items = [["training", "Training"], ["schueler", "Schüler"], ["gruppen", "Gruppen"], ["rechnungen", "Rechnung"], ["offen", "Offen"]];
  return (
    <div className="nav"><div className="nav-inner">
      {items.map(([id, label]) => (
        <button key={id} className={`nav-btn ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>{label}</button>
      ))}
    </div></div>
  );
}

function GroupOptions({ groups }) {
  const todayIso = isoDate(new Date());
  const active = groups.filter((g) => !isArchived(g, todayIso));
  const archived = groups.filter((g) => isArchived(g, todayIso));
  return (
    <>
      {active.map((g) => <option key={g.id} value={g.id}>{groupLabel(g)}</option>)}
      {archived.length > 0 && (
        <optgroup label="Archiv (vergangene Saisons)">
          {archived.map((g) => <option key={g.id} value={g.id}>{groupLabel(g)}</option>)}
        </optgroup>
      )}
    </>
  );
}

function GroupMultiSelect({ groups, selected, onToggle }) {
  const [open, setOpen] = useState(false);
  const summary = selected.length === 0 ? "— keine Gruppe —" : groups.filter((g) => selected.includes(g.id)).map((g) => g.name).join(", ");
  return (
    <div>
      <button type="button" className="row" onClick={() => setOpen((o) => !o)}
        style={{ background: "var(--surface2)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 12px", cursor: "pointer", width: "100%" }}>
        <span style={{ color: selected.length ? "var(--chalk)" : "var(--chalk-dim)" }}>{summary}</span>
        <span className="tag">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="col" style={{ gap: 6, marginTop: 6 }}>
          {groups.map((g) => {
            const on = selected.includes(g.id);
            return (
              <button key={g.id} type="button" className="row" onClick={() => onToggle(g.id)}
                style={{ background: on ? "rgba(215,242,44,0.1)" : "var(--surface2)", border: `1px solid ${on ? "var(--ball)" : "var(--line)"}`, borderRadius: 8, padding: "10px 12px", cursor: "pointer", width: "100%" }}>
                <span style={{ color: on ? "var(--ball)" : "var(--chalk)" }}>{groupLabel(g)}</span>
                <span style={{ color: on ? "var(--ball)" : "var(--chalk-dim)" }}>{on ? "✓" : ""}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function QuickGroupCreate({ suggestedName, onAddGroup, onCreated }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [oneOff, setOneOff] = useState(true);
  const [weekday, setWeekday] = useState(0);
  const [time, setTime] = useState("16:00");
  const [duration, setDuration] = useState(60);
  const [oneOffDate, setOneOffDate] = useState("");

  const startOpen = () => {
    setName(suggestedName || "");
    setOpen(true);
  };

  const submit = async () => {
    if (!name.trim() || (oneOff && !oneOffDate)) return;
    const created = await onAddGroup(name, weekday, time, duration, oneOff ? oneOffDate : null, true);
    if (created) {
      onCreated(created.id);
      setOpen(false);
      setName(""); setOneOffDate("");
    }
  };

  if (!open) {
    return (
      <button type="button" className="tag" style={{ background: "none", border: "1px dashed var(--line)", borderRadius: 8, padding: "8px 10px", cursor: "pointer", width: "100%", color: "var(--chalk-dim)" }}
        onClick={startOpen}>
        + Neue Gruppe / Einzeltraining direkt hier anlegen
      </button>
    );
  }
  return (
    <div className="card col" style={{ background: "var(--surface2)" }}>
      <input placeholder="Bezeichnung (z. B. Einzel - Noah)" value={name} onChange={(e) => setName(e.target.value)} />
      <label className="row" style={{ cursor: "pointer" }}>
        <span className="tag" style={{ fontSize: 13, textTransform: "none", letterSpacing: 0 }}>Einmaliges Training (Schnuppertraining)</span>
        <input type="checkbox" style={{ width: "auto" }} checked={oneOff} onChange={(e) => setOneOff(e.target.checked)} />
      </label>
      <div className="gap2">
        {oneOff ? (
          <input type="date" value={oneOffDate} onChange={(e) => setOneOffDate(e.target.value)} style={{ flex: 2 }} />
        ) : (
          <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} style={{ flex: 2 }}>
            {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}
          </select>
        )}
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ flex: 1 }} />
      </div>
      <div className="gap2" style={{ alignItems: "center" }}>
        <input type="number" min="15" step="15" value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
        <span className="tag" style={{ whiteSpace: "nowrap" }}>Minuten Dauer</span>
      </div>
      <div className="gap2">
        <button className="btn-primary" style={{ flex: 1 }} disabled={oneOff && !oneOffDate} onClick={submit}>Anlegen &amp; zuweisen</button>
        <button className="btn-primary" style={{ flex: 1, background: "var(--surface2)", color: "var(--chalk)", border: "1px solid var(--line)" }} onClick={() => setOpen(false)}>Abbrechen</button>
      </div>
    </div>
  );
}

function StudentsTab({ students, groups, onAdd, onDelete, onUpdate, onStartInjury, onEndInjury, onRemoveInjury, onAddGroup }) {
  const [name, setName] = useState("");
  const [groupIds, setGroupIds] = useState([]);
  const [isSchoolchild, setIsSchoolchild] = useState(true);
  const [editingId, setEditingId] = useState(null);
  const [injuryEditId, setInjuryEditId] = useState(null);
  const [injuryDate, setInjuryDate] = useState("");

  const toggleGroup = (gid) => {
    setGroupIds((prev) => (prev.includes(gid) ? prev.filter((id) => id !== gid) : [...prev, gid]));
  };
  const today = isoDate(new Date());

  return (
    <div>
      <div className="disp" style={{ fontSize: 18, marginBottom: 12, position: "sticky", top: 0, background: "var(--bg)", paddingTop: 4, zIndex: 5 }}>Schüler anlegen</div>
      <div className="card col" style={{ position: "sticky", top: 34, zIndex: 5, boxShadow: "0 8px 12px -6px rgba(0,0,0,0.4)" }}>
        <input placeholder="Name des Schülers" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="tag">Gruppen (mehrere möglich, z. B. Gruppentraining + Einzeltraining)</div>
        {groups.length === 0 ? <div className="tag" style={{ color: "var(--clay)" }}>Lege zuerst eine Gruppe an (Tab „Gruppen").</div> : (
          <GroupMultiSelect groups={groups} selected={groupIds} onToggle={toggleGroup} />
        )}
        <QuickGroupCreate suggestedName={name ? `Einzel - ${name}` : ""} onAddGroup={onAddGroup}
          onCreated={(gid) => {
            const newGroupIds = [...groupIds, gid];
            if (name.trim()) {
              onAdd(name, newGroupIds, isSchoolchild);
              setName(""); setGroupIds([]);
            } else {
              setGroupIds(newGroupIds);
            }
          }} />
        <label className="row" style={{ cursor: "pointer" }}>
          <span className="tag" style={{ fontSize: 13, textTransform: "none", letterSpacing: 0 }}>Geht noch zur Schule (betrifft Ferienregelung)</span>
          <input type="checkbox" style={{ width: "auto" }} checked={isSchoolchild} onChange={(e) => setIsSchoolchild(e.target.checked)} />
        </label>
        <button className="btn-primary" onClick={() => { onAdd(name, groupIds, isSchoolchild); setName(""); setGroupIds([]); }}>+ Schüler hinzufügen</button>
      </div>
      <div className="net-divider" />
      <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Alle Schüler ({students.length})</div>
      {students.length === 0 && <div className="empty">Noch keine Schüler angelegt.</div>}
      {students.map((s) => {
        if (editingId === s.id) {
          return (
            <EditStudentCard key={s.id} student={s} groups={groups} onAddGroup={onAddGroup} onCancel={() => setEditingId(null)}
              onSave={(patch) => { onUpdate(s.id, patch); setEditingId(null); }} />
          );
        }
        const openInjury = currentInjuryPeriod(s);
        const openInjuryIdx = (s.injuries || []).length - 1;
        const editingInjury = injuryEditId === s.id;
        return (
          <div key={s.id} className="card" style={{ marginBottom: 8, opacity: openInjury ? 0.75 : 1 }}>
            <div className="row">
              <div>
                <div className="row" style={{ gap: 6, justifyContent: "flex-start" }}>
                  <div style={{ fontWeight: 500 }}>{s.name}</div>
                  {openInjury && (
                    <span className="tag" style={{ color: "var(--clay)", border: "1px solid var(--clay)", borderRadius: 999, padding: "1px 4px 1px 7px", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      verletzt seit {dateLabel(openInjury.from)}
                      <button type="button" title="Versehentliche Meldung zurücknehmen" style={{ background: "none", border: "none", color: "var(--clay)", cursor: "pointer", padding: 0, fontSize: 12 }}
                        onClick={() => onRemoveInjury(s.id, openInjuryIdx)}>✕</button>
                    </span>
                  )}
                </div>
                <div className="tag">
                  {(s.group_ids || []).length > 0 ? s.group_ids.map((gid) => groups.find((g) => g.id === gid)?.name).filter(Boolean).join(", ") : "— keine Gruppe —"}
                  {" · "}{s.is_schoolchild ? "Schüler" : "Kein Schüler"}
                </div>
              </div>
              <div className="gap2">
                <button className="icon-btn" title={openInjury ? "Genesen melden" : "Verletzt melden"} style={{ color: openInjury ? "var(--paid-green)" : "var(--clay)", fontSize: 18 }}
                  onClick={() => { setInjuryEditId(editingInjury ? null : s.id); setInjuryDate(today); setEditingId(null); }}>
                  {openInjury ? "💚" : "🤕"}
                </button>
                <button className="icon-btn" style={{ color: "var(--chalk-dim)" }} onClick={() => setEditingId(s.id)}>✎</button>
                <button className="icon-btn" onClick={() => onDelete(s.id)}>✕</button>
              </div>
            </div>
            {editingInjury && (
              <div className="gap2" style={{ marginTop: 10, alignItems: "center" }}>
                <input type="date" value={injuryDate} onChange={(e) => setInjuryDate(e.target.value)} style={{ flex: 1 }} />
                <button className="btn-primary" style={{ width: "auto", padding: "8px 14px" }}
                  onClick={() => {
                    if (openInjury) onEndInjury(s.id, injuryDate); else onStartInjury(s.id, injuryDate);
                    setInjuryEditId(null);
                  }}>
                  {openInjury ? "Ende bestätigen" : "Beginn bestätigen"}
                </button>
                {openInjury && (
                  <button className="btn-primary" style={{ width: "auto", padding: "8px 14px", background: "var(--surface2)", color: "var(--clay)", border: "1px solid var(--clay)" }}
                    onClick={() => { onRemoveInjury(s.id, openInjuryIdx); setInjuryEditId(null); }}>
                    War ein Versehen — löschen
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function EditStudentCard({ student, groups, onSave, onCancel, onAddGroup }) {
  const [name, setName] = useState(student.name);
  const [groupIds, setGroupIds] = useState(student.group_ids || []);
  const [isSchoolchild, setIsSchoolchild] = useState(!!student.is_schoolchild);
  const toggleGroup = (gid) => {
    setGroupIds((prev) => (prev.includes(gid) ? prev.filter((id) => id !== gid) : [...prev, gid]));
  };
  return (
    <div className="card col" style={{ marginBottom: 8, borderColor: "var(--ball)" }}>
      <input placeholder="Name des Schülers" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="tag">Gruppen (mehrere möglich)</div>
      <GroupMultiSelect groups={groups} selected={groupIds} onToggle={toggleGroup} />
      <QuickGroupCreate suggestedName={`Einzel - ${student.name}`} onAddGroup={onAddGroup} onCreated={(gid) => setGroupIds((prev) => [...prev, gid])} />
      <label className="row" style={{ cursor: "pointer" }}>
        <span className="tag" style={{ fontSize: 13, textTransform: "none", letterSpacing: 0 }}>Geht noch zur Schule (betrifft Ferienregelung)</span>
        <input type="checkbox" style={{ width: "auto" }} checked={isSchoolchild} onChange={(e) => setIsSchoolchild(e.target.checked)} />
      </label>
      <div className="gap2">
        <button className="btn-primary" style={{ flex: 1 }} onClick={() => onSave({ name: name.trim(), groupIds, is_schoolchild: isSchoolchild })}>Speichern</button>
        <button className="btn-primary" style={{ flex: 1, background: "var(--surface2)", color: "var(--chalk)" }} onClick={onCancel}>Abbrechen</button>
      </div>
    </div>
  );
}

function GroupsTab({ groups, students, onAdd, onUpdate, onStartSeason, onDelete, onAddExtraDate, onRemoveExtraDate }) {
  const [name, setName] = useState("");
  const [weekday, setWeekday] = useState(0);
  const [time, setTime] = useState("16:00");
  const [duration, setDuration] = useState(60);
  const [oneOff, setOneOff] = useState(false);
  const [oneOffDate, setOneOffDate] = useState("");
  const [expandedId, setExpandedId] = useState(null);
  const [newExtraDate, setNewExtraDate] = useState("");
  const [newExtraDuration, setNewExtraDuration] = useState("");
  const todayIso = isoDate(new Date());
  const currentSeason = seasonOf(todayIso);
  const seasonChoices = [currentSeason];
  const [seasonIdx, setSeasonIdx] = useState(0);
  const [showArchive, setShowArchive] = useState(false);
  const [editing, setEditing] = useState(null); // { id, name, weekday, time, duration }

  // Neue Saison starten: Quelle = Gruppen der zuletzt endenden Saison
  const seasonal = groups.filter((g) => !g.is_individual && !g.one_off_date && g.valid_until);
  const latestEnd = seasonal.reduce((m, g) => (g.valid_until > m ? g.valid_until : m), "");
  const sourceGroups = latestEnd ? seasonal.filter((g) => g.valid_until === latestEnd) : [];
  const targetSeason = latestEnd ? nextSeasonOf({ to: latestEnd }) : null;
  // Neue Saison erst in den letzten 30 Tagen vor ihrem Beginn startbar (Schutz vor Versehen)
  const inWindow = targetSeason ? targetSeason.from <= isoDate(new Date(Date.now() + 30 * 86400000)) : false;
  const targetExists = targetSeason ? groups.some((g) => g.valid_from === targetSeason.from && !g.is_individual && !g.one_off_date) : false;
  const sourceSeasonName = sourceGroups[0]?.season || "letzte Saison";

  const renderGroupCard = (g) => {
    const members = students.filter((s) => (s.group_ids || []).includes(g.id));
    const expanded = expandedId === g.id;
    const extraDates = g.extra_dates || [];
    return (
      <div key={g.id} className="card" style={{ marginBottom: 8 }}>
        <button className="row" style={{ width: "100%", background: "none", border: "none", cursor: "pointer", textAlign: "left" }} onClick={() => { setExpandedId(expanded ? null : g.id); setNewExtraDate(""); setNewExtraDuration(String(g.duration)); }}>
          <div>
            <div style={{ fontWeight: 500 }}>{g.name}</div>
            <div className="tag">{g.season ? `${g.season} · ` : ""}{g.one_off_date ? `Einmalig, ${dateLabel(g.one_off_date)}` : WEEKDAYS[g.weekday]} · {g.time} Uhr · {g.duration} Min · {members.length} Schüler{extraDates.length > 0 ? ` · ${extraDates.length} Extra-Termin${extraDates.length !== 1 ? "e" : ""}` : ""}</div>
          </div>
          <span className="tag">{expanded ? "▲" : "▼"}</span>
        </button>
        {expanded && (
          <div style={{ marginTop: 10 }}>
            <div className="net-divider" style={{ margin: "0 0 10px" }} />
            {members.length === 0 ? <div className="tag">Keine Schüler in dieser Gruppe.</div> : (
              <div className="col" style={{ gap: 4 }}>
                {members.map((m) => <div key={m.id} style={{ fontSize: 14 }}>• {m.name}</div>)}
              </div>
            )}
            <div className="net-divider" style={{ margin: "10px 0" }} />
            <div className="tag" style={{ marginBottom: 6 }}>Zusätzliche Termine (z. B. ein weiteres Einzeltraining an einem anderen Tag)</div>
            {extraDates.length > 0 && (
              <div className="col" style={{ gap: 6, marginBottom: 10 }}>
                {extraDates.map((d) => (
                  <div key={d} className="row">
                    <span style={{ fontSize: 14 }}>{dateLabel(d)}</span>
                    <button className="icon-btn" onClick={() => onRemoveExtraDate(g.id, d)}>✕</button>
                  </div>
                ))}
              </div>
            )}
            <div className="gap2" style={{ marginBottom: 6 }}>
              <input type="date" value={expandedId === g.id ? newExtraDate : ""} onChange={(e) => setNewExtraDate(e.target.value)} style={{ flex: 2 }} />
              <input type="number" min="15" step="15" placeholder="Min" value={expandedId === g.id ? newExtraDuration : ""} onChange={(e) => setNewExtraDuration(e.target.value)} style={{ flex: 1 }} />
            </div>
            <div className="gap2" style={{ marginBottom: 10, alignItems: "center" }}>
              <span className="tag" style={{ whiteSpace: "nowrap" }}>Minuten Dauer (Standard: {g.duration})</span>
              <button className="btn-primary" style={{ width: "auto", padding: "8px 14px", marginLeft: "auto" }} disabled={!newExtraDate}
                onClick={() => { onAddExtraDate(g.id, newExtraDate, newExtraDuration); setNewExtraDate(""); setNewExtraDuration(String(g.duration)); }}>
                + Termin
              </button>
            </div>
            {!g.one_off_date && (
              editing && editing.id === g.id ? (
                <div className="col" style={{ marginBottom: 10 }}>
                  <div className="tag">Gruppe bearbeiten (gilt für die ganze Saison dieser Gruppe)</div>
                  <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                  <div className="gap2">
                    <select value={editing.weekday} onChange={(e) => setEditing({ ...editing, weekday: Number(e.target.value) })} style={{ flex: 2 }}>
                      {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}
                    </select>
                    <input type="time" value={editing.time} onChange={(e) => setEditing({ ...editing, time: e.target.value })} style={{ flex: 1 }} />
                  </div>
                  <div className="gap2" style={{ alignItems: "center" }}>
                    <input type="number" min="15" step="15" value={editing.duration} onChange={(e) => setEditing({ ...editing, duration: Number(e.target.value) })} />
                    <span className="tag" style={{ whiteSpace: "nowrap" }}>Minuten</span>
                  </div>
                  <div className="gap2">
                    <button className="btn-primary" onClick={() => { onUpdate(g.id, { name: editing.name.trim() || g.name, weekday: editing.weekday, time: editing.time, duration: editing.duration }); setEditing(null); }}>Speichern</button>
                    <button className="pill" onClick={() => setEditing(null)}>Abbrechen</button>
                  </div>
                </div>
              ) : (
                <button className="pill" style={{ marginBottom: 10 }} onClick={() => setEditing({ id: g.id, name: g.name, weekday: g.weekday ?? 0, time: g.time, duration: g.duration })}>✎ Tag / Uhrzeit / Dauer ändern</button>
              )
            )}
            <div><button className="icon-btn" onClick={() => onDelete(g.id)}>✕ Gruppe löschen</button></div>
          </div>
        )}
      </div>
    );
  };

  const regularGroups = groups.filter((g) => !g.is_individual && !isArchived(g, todayIso));
  const archivedGroups = groups.filter((g) => !g.is_individual && isArchived(g, todayIso));
  const individualGroups = groups.filter((g) => g.is_individual);

  return (
    <div>
      <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Gruppe anlegen</div>
      <div className="card col">
        <input placeholder="Gruppenname (z. B. Kids Mittwoch)" value={name} onChange={(e) => setName(e.target.value)} />
        {!oneOff && <div className="tag">Gilt für: {currentSeason.name} (bis {dateLabel(currentSeason.to)})</div>}
        <label className="row" style={{ cursor: "pointer" }}>
          <span className="tag" style={{ fontSize: 13, textTransform: "none", letterSpacing: 0 }}>Einmaliges Training (z. B. Schnuppertraining)</span>
          <input type="checkbox" style={{ width: "auto" }} checked={oneOff} onChange={(e) => setOneOff(e.target.checked)} />
        </label>
        <div className="gap2">
          {oneOff ? (
            <input type="date" value={oneOffDate} onChange={(e) => setOneOffDate(e.target.value)} style={{ flex: 2 }} />
          ) : (
            <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} style={{ flex: 2 }}>
              {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}
            </select>
          )}
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ flex: 1 }} />
        </div>
        <div className="gap2" style={{ alignItems: "center" }}>
          <input type="number" min="15" step="15" value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
          <span className="tag" style={{ whiteSpace: "nowrap" }}>Minuten Dauer</span>
        </div>
        <button className="btn-primary" disabled={oneOff && !oneOffDate}
          onClick={() => { onAdd(name, weekday, time, duration, oneOff ? oneOffDate : null, false, oneOff ? null : seasonChoices[seasonIdx]); setName(""); setOneOffDate(""); setOneOff(false); }}>
          + {oneOff ? "Einmaliges Training" : "Gruppe"} anlegen
        </button>
        <div className="tag">Für ein einzelnes Einzeltraining eines Schülers: im Tab „Schüler" direkt beim jeweiligen Schüler anlegen.</div>
      </div>
      <div className="net-divider" />
      {targetSeason && sourceGroups.length > 0 && !targetExists && inWindow && (
        <>
          <div className="card col" style={{ borderColor: "var(--ball)" }}>
            <div style={{ fontWeight: 500 }}>Neue Saison starten: {targetSeason.name}</div>
            <div className="tag" style={{ textTransform: "none", letterSpacing: 0, fontSize: 13 }}>
              Kopiert alle {sourceGroups.length} Gruppen aus „{sourceSeasonName}" samt Schülern in die neue Saison (gültig {dateLabel(targetSeason.from)} – {dateLabel(targetSeason.to)}). Danach kannst du bei jeder Gruppe Tag/Uhrzeit ändern und Schüler im Tab „Schüler" umsortieren. Die alten Gruppen und ihre Rechnungen bleiben unverändert im Archiv.
            </div>
            <button className="btn-primary" onClick={() => { if (confirm(`Gruppen aus „${sourceSeasonName}" nach „${targetSeason.name}" kopieren?`)) onStartSeason(sourceGroups, targetSeason); }}>
              ⟳ Neue Saison starten
            </button>
          </div>
          <div className="net-divider" />
        </>
      )}
      <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Gruppen ({regularGroups.length})</div>
      {regularGroups.length === 0 && <div className="empty">Noch keine Gruppen angelegt.</div>}
      {regularGroups.map(renderGroupCard)}

      {archivedGroups.length > 0 && (
        <>
          <div className="net-divider" />
          <button className="row" style={{ width: "100%", background: "none", border: "none", cursor: "pointer", marginBottom: 12 }} onClick={() => setShowArchive((v) => !v)}>
            <span className="disp" style={{ fontSize: 18 }}>Archiv ({archivedGroups.length})</span>
            <span className="tag">{showArchive ? "▲" : "▼"}</span>
          </button>
          {showArchive && archivedGroups.map(renderGroupCard)}
        </>
      )}
      {individualGroups.length > 0 && (
        <>
          <div className="net-divider" />
          <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Einzeltrainings ({individualGroups.length})</div>
          {individualGroups.map(renderGroupCard)}
        </>
      )}
    </div>
  );
}

function MonthOverview({ groups, students, attendance, year, monthIdx, renderSession }) {
  const [openKey, setOpenKey] = useState(null);
  const sessions = [];
  groups.forEach((group) => {
    sessionDates(group, year, monthIdx).forEach((d) => {
      const dateIso = isoDate(d);
      const entry = attendance[`${group.id}__${dateIso}`] || { cancelled: false, present: {}, moved_to: null };
      const effectiveIso = entry.moved_to || dateIso;
      const groupStudents = students.filter((s) => (s.group_ids || []).includes(group.id));
      const presentCount = groupStudents.filter((s) => entry.present[s.id]).length;
      sessions.push({ dateIso: effectiveIso, origIso: dateIso, group, cancelled: entry.cancelled, presentCount, total: groupStudents.length, moved: !!entry.moved_to });
    });
  });
  sessions.sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  if (sessions.length === 0) return <div className="empty">Keine Trainings in diesem Monat.</div>;

  return (
    <div className="col" style={{ gap: 8 }}>
      {sessions.map((s, idx) => {
        const key = `${s.group.id}__${s.origIso}`;
        const open = openKey === key;
        if (open) {
          return (
            <div key={key}>
              <button className="pill" style={{ marginBottom: 6 }} onClick={() => setOpenKey(null)}>▲ Schließen</button>
              {renderSession(s.group, s.origIso, true)}
            </div>
          );
        }
        return (
          <button key={key} className="card row" style={{ width: "100%", cursor: "pointer", opacity: s.cancelled ? 0.55 : 1 }}
            onClick={() => setOpenKey(key)}>
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: 500 }}>
                {new Date(s.dateIso + "T00:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" })}
                {" · "}{s.group.name}
                {s.moved && <span className="tag" style={{ marginLeft: 6 }}>verschoben</span>}
              </div>
              <div className="tag">
                {s.cancelled ? "Ausgefallen" : `${s.presentCount}/${s.total} anwesend markiert`}
              </div>
            </div>
            <span className="tag">Bearbeiten ▼</span>
          </button>
        );
      })}
    </div>
  );
}

function TrainingTab({ groups, students, attendance, showPast, setShowPast, groupId, setGroupId, year, monthIdx, setYear, setMonthIdx, onToggleCancel, onTogglePresent, onSetMovedDate, onSetDuration, onAddExtraParticipant, onRemoveExtraParticipant }) {
  const [movingDate, setMovingDate] = useState(null);
  const [moveValue, setMoveValue] = useState("");
  const [editingDuration, setEditingDuration] = useState(null);
  const [durationValue, setDurationValue] = useState("");
  const [addingGuestDate, setAddingGuestDate] = useState(null);
  const [guestStudentId, setGuestStudentId] = useState("");
  const [viewMode, setViewMode] = useState("group"); // "group" | "month"

  if (groups.length === 0) return <div className="empty">Lege zuerst eine Gruppe an (Tab „Gruppen").</div>;

  const shiftMonth = (delta) => {
    let m = monthIdx + delta, y = year;
    if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; }
    setMonthIdx(m); setYear(y);
  };

  const monthNav = (
    <div className="row" style={{ marginBottom: 12 }}>
      <button className="card" style={{ padding: "8px 12px", cursor: "pointer" }} onClick={() => shiftMonth(-1)}>‹</button>
      <div className="disp">{MONTHS[monthIdx]} {year}</div>
      <button className="card" style={{ padding: "8px 12px", cursor: "pointer" }} onClick={() => shiftMonth(1)}>›</button>
    </div>
  );

  const viewToggle = (
    <div className="gap2" style={{ marginBottom: 12 }}>
      <button className={`pill ${viewMode === "group" ? "on" : ""}`} onClick={() => setViewMode("group")}>Nach Gruppe</button>
      <button className={`pill ${viewMode === "month" ? "on" : ""}`} onClick={() => setViewMode("month")}>Ganzer Monat</button>
    </div>
  );

  const renderSession = (group, dateIso, showName) => {
    const groupStudents = students.filter((s) => (s.group_ids || []).includes(group.id));
        const entry = attendance[`${group.id}__${dateIso}`] || { cancelled: false, present: {}, moved_to: null, duration: null };
        const effectiveIso = entry.moved_to || dateIso;
        const effectiveLabel = new Date(effectiveIso + "T00:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
        const isMoving = movingDate === dateIso;
        const isEditingDuration = editingDuration === dateIso;
        const effectiveDuration = entry.duration || group.duration;
        return (
          <div key={`${group.id}__${dateIso}`} className="card" style={{ marginBottom: showName ? 0 : 8, opacity: entry.cancelled ? 0.55 : 1, ...(showName ? { borderColor: "var(--ball)" } : {}) }}>
            <div className="row" style={{ marginBottom: 8 }}>
              <div style={{ fontWeight: 500 }}>
                {effectiveLabel}{showName ? ` · ${group.name}` : ""}
                {entry.moved_to && <span className="tag" style={{ marginLeft: 6 }}>verschoben von {dateLabel(dateIso)}</span>}
              </div>
            </div>
            <div className="tag" style={{ marginBottom: 8 }}>
              {effectiveDuration} Min{entry.duration && entry.duration !== group.duration ? " (abweichend)" : ""}
            </div>
            <div className="gap2" style={{ marginBottom: 8, flexWrap: "wrap" }}>
              <button className="tag" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--chalk-dim)" }}
                onClick={() => { setMovingDate(isMoving ? null : dateIso); setMoveValue(effectiveIso); setEditingDuration(null); }}>
                Datum ändern
              </button>
              <button className="tag" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--chalk-dim)" }}
                onClick={() => { setEditingDuration(isEditingDuration ? null : dateIso); setDurationValue(String(effectiveDuration)); setMovingDate(null); }}>
                Dauer ändern
              </button>
              <button className="tag" style={{ background: "none", border: "none", cursor: "pointer", color: entry.cancelled ? "var(--clay)" : "var(--chalk-dim)" }} onClick={() => onToggleCancel(group.id, dateIso)}>
                {entry.cancelled ? "Ausgefallen ✕ (wieder aktivieren)" : "Als ausgefallen markieren"}
              </button>
              {!entry.cancelled && (
                <button className="tag" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--chalk-dim)" }}
                  onClick={() => { setAddingGuestDate(addingGuestDate === dateIso ? null : dateIso); setGuestStudentId(""); setMovingDate(null); setEditingDuration(null); }}>
                  + Spieler für diesen Termin
                </button>
              )}
            </div>
            {addingGuestDate === dateIso && (
              <div className="gap2" style={{ marginBottom: 10, alignItems: "center" }}>
                <select value={guestStudentId} onChange={(e) => setGuestStudentId(e.target.value)} style={{ flex: 1 }}>
                  <option value="">Schüler wählen …</option>
                  {students.filter((s) => !groupStudents.some((gs) => gs.id === s.id) && !(entry.extra_participants || []).includes(s.id)).map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <button className="btn-primary" style={{ width: "auto", padding: "8px 14px" }} disabled={!guestStudentId}
                  onClick={() => { onAddExtraParticipant(group.id, dateIso, guestStudentId); setGuestStudentId(""); setAddingGuestDate(null); }}>
                  Hinzufügen
                </button>
              </div>
            )}
            {isMoving && (
              <div className="gap2" style={{ marginBottom: 10, alignItems: "center" }}>
                <input type="date" value={moveValue} onChange={(e) => setMoveValue(e.target.value)} style={{ flex: 1 }} />
                <button className="btn-primary" style={{ width: "auto", padding: "8px 14px" }} onClick={() => { onSetMovedDate(group.id, dateIso, moveValue === dateIso ? null : moveValue); setMovingDate(null); }}>OK</button>
                {entry.moved_to && (
                  <button className="btn-primary" style={{ width: "auto", padding: "8px 14px", background: "var(--surface2)", color: "var(--chalk)" }}
                    onClick={() => { onSetMovedDate(group.id, dateIso, null); setMovingDate(null); }}>
                    Zurücksetzen
                  </button>
                )}
              </div>
            )}
            {isEditingDuration && (
              <div className="gap2" style={{ marginBottom: 10, alignItems: "center" }}>
                <input type="number" min="15" step="15" value={durationValue} onChange={(e) => setDurationValue(e.target.value)} style={{ flex: 1 }} />
                <button className="btn-primary" style={{ width: "auto", padding: "8px 14px" }}
                  onClick={() => { const v = Number(durationValue); onSetDuration(group.id, dateIso, v === group.duration ? null : v); setEditingDuration(null); }}>OK</button>
                {entry.duration && (
                  <button className="btn-primary" style={{ width: "auto", padding: "8px 14px", background: "var(--surface2)", color: "var(--chalk)" }}
                    onClick={() => { onSetDuration(group.id, dateIso, null); setEditingDuration(null); }}>
                    Zurücksetzen
                  </button>
                )}
              </div>
            )}
            {!entry.cancelled && (groupStudents.length || (entry.extra_participants || []).length ? (
              <div className="gap2" style={{ flexWrap: "wrap" }}>
                {groupStudents.map((s) => {
                  const present = !!entry.present[s.id];
                  return (
                    <button key={s.id} className={`pill ${present ? "on" : ""}`} onClick={() => onTogglePresent(group.id, dateIso, s.id)}>
                      {present ? "✓" : "✕"} {s.name}
                    </button>
                  );
                })}
                {(entry.extra_participants || []).map((id) => {
                  const s = students.find((st) => st.id === id);
                  if (!s) return null;
                  return (
                    <button key={id} className="pill on" style={{ borderStyle: "dashed" }} onClick={() => onRemoveExtraParticipant(group.id, dateIso, id)} title="Gastspieler entfernen">
                      🎾 {s.name} ✕
                    </button>
                  );
                })}
              </div>
            ) : <div className="tag">Keine Schüler in dieser Gruppe.</div>)}
          </div>
        );
  };

  if (viewMode === "month") {
    return (
      <div>
        <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Trainingserfassung</div>
        {viewToggle}
        {monthNav}
        <MonthOverview
          groups={groups} students={students} attendance={attendance} year={year} monthIdx={monthIdx}
          renderSession={renderSession}
        />
      </div>
    );
  }

  const group = groups.find((g) => g.id === groupId) || groups[0];
  const groupStudents = students.filter((s) => (s.group_ids || []).includes(group.id));
  const dates = sessionDates(group, year, monthIdx);

  return (
    <div>
      <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Trainingserfassung</div>
      {viewToggle}
      <select value={group.id} onChange={(e) => setGroupId(e.target.value)} style={{ marginBottom: 8 }}>
        <GroupOptions groups={groups} />
      </select>
      <label className="row" style={{ cursor: "pointer", marginBottom: 12 }}>
        <span className="tag" style={{ fontSize: 12, textTransform: "none", letterSpacing: 0 }}>Vergangene Saisons anzeigen (Korrekturen)</span>
        <input type="checkbox" style={{ width: "auto" }} checked={!!showPast} onChange={(e) => setShowPast(e.target.checked)} />
      </label>
      {monthNav}
      <div className="tag" style={{ marginBottom: 12 }}>
        {group.one_off_date ? `Einmaliges Training, ${dateLabel(group.one_off_date)}` : `${WEEKDAYS[group.weekday]}, ${group.time} Uhr`} · {group.duration} Min (Standard) · {groupStudents.length} Schüler
      </div>
      {dates.length === 0 && <div className="empty">{group.one_off_date ? "Der Termin liegt nicht in diesem Monat — zum passenden Monat navigieren." : "Kein passender Wochentag in diesem Monat."}</div>}
      {dates.map((d) => renderSession(group, isoDate(d), false))}
      <div className="tag" style={{ marginTop: 12 }}>Anwesenheit dient nur der Dokumentation und wirkt sich nicht auf die Rechnung aus. Ein verschobenes Datum wird für die Rechnung (inkl. Ferienprüfung) am neuen Termin gezählt.</div>
    </div>
  );
}

function InvoicesTab({ groups, biller, onSaveBiller, groupId, setGroupId, fromYear, fromMonthIdx, toYear, toMonthIdx, setFromYear, setFromMonthIdx, setToYear, setToMonthIdx, onGenerate, current, setCurrent, invoices, onTogglePaid, onDeleteInvoice, errorMessage }) {
  const [billerName, setBillerName] = useState(biller.name);
  const [billerAddress, setBillerAddress] = useState(biller.address);
  const [paymentInfo, setPaymentInfo] = useState(biller.paymentInfo);
  const [expandedPeriodId, setExpandedPeriodId] = useState(null);
  useEffect(() => { setBillerName(biller.name); setBillerAddress(biller.address); setPaymentInfo(biller.paymentInfo); }, [biller]);
  const persistBiller = () => onSaveBiller(billerName, billerAddress, paymentInfo);

  const activeGroupId = groupId || groups[0]?.id;
  const rangeInvalid = toYear < fromYear || (toYear === fromYear && toMonthIdx < fromMonthIdx);
  const groupInvoices = invoices.filter((i) => i.group_id === activeGroupId).sort((a, b) => monthNum(b.year, b.month_idx) - monthNum(a.year, a.month_idx));
  const willOverlap = !rangeInvalid && groupInvoices.some((i) => invoiceOverlapsRange(i, fromYear, fromMonthIdx, toYear, toMonthIdx));

  return (
    <div>
      <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Rechnung erstellen</div>
      <div className="card col" style={{ marginBottom: 12 }}>
        <input placeholder="Dein Name (für Grußformel)" value={billerName} onChange={(e) => setBillerName(e.target.value)} onBlur={persistBiller} />
        <input placeholder="Adresse (optional)" value={billerAddress} onChange={(e) => setBillerAddress(e.target.value)} onBlur={persistBiller} />
        <input placeholder="Zahlungsinfo (z. B. PayPal/IBAN)" value={paymentInfo} onChange={(e) => setPaymentInfo(e.target.value)} onBlur={persistBiller} />
      </div>
      <div className="card col">
        {groups.length === 0 ? <div className="tag">Keine Gruppen vorhanden</div> : (
          <select value={activeGroupId} onChange={(e) => setGroupId(e.target.value)}>
            <GroupOptions groups={groups} />
          </select>
        )}
        {groupInvoices.length > 0 && (
          <div className="tag">
            Bereits abgerechnet für diese Gruppe: {groupInvoices.map((i) => periodLabel(i)).join(" · ")}
          </div>
        )}
        <div className="tag">Von</div>
        <div className="gap2">
          <select value={fromMonthIdx} onChange={(e) => setFromMonthIdx(Number(e.target.value))} style={{ flex: 2 }}>
            {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
          </select>
          <input type="number" value={fromYear} onChange={(e) => setFromYear(Number(e.target.value))} style={{ flex: 1 }} />
        </div>
        <div className="tag">Bis (einschließlich)</div>
        <div className="gap2">
          <select value={toMonthIdx} onChange={(e) => setToMonthIdx(Number(e.target.value))} style={{ flex: 2 }}>
            {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
          </select>
          <input type="number" value={toYear} onChange={(e) => setToYear(Number(e.target.value))} style={{ flex: 1 }} />
        </div>
        {rangeInvalid && <div className="tag" style={{ color: "var(--clay)" }}>„Bis" darf nicht vor „Von" liegen.</div>}
        {willOverlap && <div className="tag" style={{ color: "var(--clay)" }}>Überschneidet sich mit einer bestehenden Rechnung – die wird beim Erstellen automatisch durch die neu berechnete ersetzt.</div>}
        {errorMessage && (
          <div className="tag" style={{ color: "var(--clay)", background: "rgba(193,85,46,0.15)", padding: "8px 10px", borderRadius: 8 }}>
            ⚠ {errorMessage}
          </div>
        )}
        <button className="btn-primary" disabled={groups.length === 0 || rangeInvalid} onClick={() => onGenerate(activeGroupId, fromYear, fromMonthIdx, toYear, toMonthIdx)}>⬇ PDF-Rechnung erstellen</button>
        <div className="tag">Für nur einen Monat einfach bei „Von" und „Bis" denselben Monat wählen. Erstellt eine gemeinsame PDF für die ganze Gruppe.</div>
      </div>

      {current && <InvoiceView invoice={current} biller={biller} onTogglePaid={onTogglePaid} onDelete={onDeleteInvoice} />}

      <div className="net-divider" />
      <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Übersicht nach Gruppe</div>
      {invoices.length === 0 && <div className="empty">Noch keine Rechnungen erstellt.</div>}
      {groups.map((g) => {
        const periods = invoices
          .filter((i) => i.group_id === g.id)
          .sort((a, b) => monthNum(a.year, a.month_idx) - monthNum(b.year, b.month_idx));
        if (periods.length === 0) return null;
        return (
          <div key={g.id} className="card" style={{ marginBottom: 8 }}>
            <div style={{ fontWeight: 500, marginBottom: 8 }}>{g.name}</div>
            <div className="col" style={{ gap: 6 }}>
              {periods.map((inv) => {
                const unpaid = (inv.students || []).map((s, idx) => ({ ...s, idx })).filter((s) => !s.paid);
                const expanded = expandedPeriodId === inv.id;
                return (
                  <div key={inv.id} style={{ background: "var(--surface2)", border: "1px solid var(--line)", borderRadius: 8, padding: "8px 10px" }}>
                    <button className="row" style={{ background: "none", border: "none", cursor: "pointer", width: "100%", padding: 0 }}
                      onClick={() => setExpandedPeriodId(expanded ? null : inv.id)}>
                      <span style={{ fontSize: 14 }}>{periodLabel(inv)}</span>
                      <span className="tag" style={{ color: unpaid.length > 0 ? "var(--clay)" : "var(--paid-green)" }}>
                        {fmtEUR(inv.total)} · {unpaid.length > 0 ? `${unpaid.length} offen` : "bezahlt"}
                      </span>
                    </button>
                    {expanded && (
                      <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                        {unpaid.length === 0 ? (
                          <div className="tag" style={{ color: "var(--paid-green)" }}>Alle Schüler haben bezahlt.</div>
                        ) : (
                          <div className="col" style={{ gap: 6 }}>
                            {unpaid.map((s) => (
                              <div key={s.idx} className="row">
                                <span style={{ fontSize: 13 }}>{s.name}</span>
                                <div className="gap2" style={{ alignItems: "center" }}>
                                  <span style={{ fontSize: 13, color: "var(--clay)" }}>{fmtEUR(s.total)}</span>
                                  <button className="pill" style={{ fontSize: 11, padding: "4px 8px" }} onClick={() => onTogglePaid(inv.id, s.idx, true)}>
                                    ✓ bezahlt
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        <button className="tag" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--chalk-dim)", marginTop: 8 }} onClick={() => setCurrent(inv)}>
                          Volle Rechnung anzeigen →
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      <div className="net-divider" />
      <div className="disp" style={{ fontSize: 18, marginBottom: 12 }}>Verlauf, chronologisch ({invoices.length})</div>
      {invoices.length === 0 && <div className="empty">Noch keine Rechnungen erstellt.</div>}
      {invoices.map((inv) => {
        const openCount = (inv.students || []).filter((s) => !s.paid).length;
        return (
          <button key={inv.id} className="card" style={{ textAlign: "left", width: "100%", marginBottom: 8, cursor: "pointer" }} onClick={() => setCurrent(inv)}>
            <div style={{ fontWeight: 500 }}>{inv.group_name} — {periodLabel(inv)}</div>
            <div className="tag">
              {inv.held_count} Trainings · Gesamt {fmtEUR(inv.total)}
              {" · "}
              <span style={{ color: openCount > 0 ? "var(--clay)" : "var(--paid-green)" }}>{openCount > 0 ? `${openCount} offen` : "alle bezahlt"}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function periodLabel(inv) {
  const toY = inv.to_year ?? inv.year;
  const toM = inv.to_month_idx ?? inv.month_idx;
  if (toY === inv.year && toM === inv.month_idx) return `${MONTHS[inv.month_idx]} ${inv.year}`;
  return `${MONTHS[inv.month_idx]} ${inv.year} – ${MONTHS[toM]} ${toY}`;
}

function monthNum(year, monthIdx) { return year * 12 + monthIdx; }

// Prüft, ob sich der Zeitraum einer bestehenden Rechnung mit dem angefragten Zeitraum überschneidet.
function invoiceOverlapsRange(inv, fromYear, fromMonthIdx, toYear, toMonthIdx) {
  const invFrom = monthNum(inv.year, inv.month_idx);
  const invTo = monthNum(inv.to_year ?? inv.year, inv.to_month_idx ?? inv.month_idx);
  return invFrom <= monthNum(toYear, toMonthIdx) && monthNum(fromYear, fromMonthIdx) <= invTo;
}

function dateLabel(dateIso) {
  const [, m, d] = dateIso.split("-");
  return `${d}.${m}`;
}

function dateSuffix(d) {
  const parts = [];
  if (d.note) parts.push(d.note);
  if (d.movedFromIso) parts.push(`ursprünglich am: ${dateLabel(d.movedFromIso)}.`);
  return parts.length ? ` (${parts.join("; ")})` : "";
}

// Wie dateSuffix, aber ohne Teilnehmernamen — für Layouts, in denen die Namen
// bereits in einer eigenen Spalte stehen (z. B. Tabellen-Format).
function dateSuffixNoNames(d) {
  const parts = [];
  if (d.durationNote) parts.push(d.durationNote);
  if (d.movedFromIso) parts.push(`ursprünglich am: ${dateLabel(d.movedFromIso)}.`);
  return parts.length ? ` (${parts.join("; ")})` : "";
}

function InvoiceView({ invoice, biller, onTogglePaid, onDelete }) {
  const dates = invoice.dates || [];
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="disp" style={{ fontSize: 16, marginBottom: 10 }}>{invoice.group_name} — {periodLabel(invoice)}</div>
      <div className="tag" style={{ marginBottom: 6 }}>Trainings ({dates.length}):</div>
      <div style={{ fontSize: 14, marginBottom: 10 }}>
        {dates.map((d) => (
          <div key={d.dateIso}>• {dateLabel(d.dateIso)}{dateSuffix(d)}</div>
        ))}
      </div>
      {(invoice.injury_notes || []).length > 0 && (
        <div style={{ marginBottom: 10 }}>
          {invoice.injury_notes.map((line, idx) => (
            <div key={idx} className="tag" style={{ color: "var(--clay)", fontSize: 12 }}>⚠ {line}</div>
          ))}
        </div>
      )}
      <div className="net-divider" style={{ margin: "10px 0" }} />
      {(invoice.students || []).map((s, idx) => (
        <div key={`${s.id}-${idx}`} className="row" style={{ margin: "6px 0" }}>
          <span>{s.name}: {s.formula}</span>
          <div className="gap2" style={{ alignItems: "center" }}>
            <span className="disp" style={{ whiteSpace: "nowrap" }}>= {fmtEUR(s.total)}</span>
            {onTogglePaid && (
              <button className="pill" style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => onTogglePaid(invoice.id, idx, !s.paid)}>
                {s.paid ? "✓ bezahlt" : "offen"}
              </button>
            )}
          </div>
        </div>
      ))}
      <div className="net-divider" style={{ margin: "10px 0" }} />
      <div className="row"><span className="disp" style={{ fontSize: 16 }}>Gesamt</span><span className="disp" style={{ fontSize: 18, color: "var(--ball)" }}>{fmtEUR(invoice.total)}</span></div>
      <button className="btn-primary" style={{ marginTop: 12 }} onClick={() => downloadInvoicePdf(invoice, biller)}>⬇ PDF erneut herunterladen</button>
      {onDelete && !confirmingDelete && (
        <button className="tag" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--clay)", marginTop: 12, width: "100%", textAlign: "center" }}
          onClick={() => setConfirmingDelete(true)}>
          ✕ Rechnung löschen
        </button>
      )}
      {onDelete && confirmingDelete && (
        <div className="col" style={{ marginTop: 12, gap: 8 }}>
          <div className="tag" style={{ color: "var(--clay)", textAlign: "center" }}>Wirklich unwiderruflich löschen?</div>
          <div className="gap2">
            <button className="btn-primary" style={{ flex: 1, background: "var(--clay)", color: "var(--chalk)" }} onClick={() => { onDelete(invoice.id); setConfirmingDelete(false); }}>
              Ja, löschen
            </button>
            <button className="btn-primary" style={{ flex: 1, background: "var(--surface2)", color: "var(--chalk)" }} onClick={() => setConfirmingDelete(false)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function OpenPaymentsTab({ invoices, onTogglePaid }) {
  const [expandedId, setExpandedId] = useState(null);
  const [expandedOverviewId, setExpandedOverviewId] = useState(null);

  const byStudent = new Map();
  invoices.forEach((inv) => {
    (inv.students || []).forEach((s, idx) => {
      if (s.paid) return;
      if (!byStudent.has(s.id)) byStudent.set(s.id, { id: s.id, name: s.name, total: 0, items: [] });
      const entry = byStudent.get(s.id);
      entry.total += s.total;
      entry.items.push({ invoiceId: inv.id, groupName: inv.group_name, period: periodLabel(inv), amount: s.total, lineIndex: idx });
    });
  });
  const openStudents = [...byStudent.values()].sort((a, b) => b.total - a.total);
  const grandTotal = openStudents.reduce((sum, s) => sum + s.total, 0);

  // Vollständige Übersicht: jeder Schüler über alle Rechnungen hinweg (bezahlt + offen).
  const overviewByStudent = new Map();
  invoices.forEach((inv) => {
    (inv.students || []).forEach((s, idx) => {
      if (!overviewByStudent.has(s.id)) overviewByStudent.set(s.id, { id: s.id, name: s.name, trainings: 0, cost: 0, paid: 0, items: [] });
      const entry = overviewByStudent.get(s.id);
      entry.trainings += s.count || 0;
      entry.cost += s.total;
      if (s.paid) entry.paid += s.total;
      entry.items.push({ invoiceId: inv.id, groupName: inv.group_name, period: periodLabel(inv), amount: s.total, trainings: s.count || 0, paid: !!s.paid, lineIndex: idx });
    });
  });
  const overviewStudents = [...overviewByStudent.values()].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div>
      <div className="disp" style={{ fontSize: 18, marginBottom: 4 }}>Offene Zahlungen</div>
      <div className="tag" style={{ marginBottom: 12 }}>Gesamt offen: <span style={{ color: "var(--clay)" }}>{fmtEUR(grandTotal)}</span></div>
      {openStudents.length === 0 && <div className="empty">Alles bezahlt. 🎾</div>}
      {openStudents.map((s) => {
        const expanded = expandedId === s.id;
        return (
          <div key={s.id} className="card" style={{ marginBottom: 8 }}>
            <button className="row" style={{ width: "100%", background: "none", border: "none", cursor: "pointer", textAlign: "left" }} onClick={() => setExpandedId(expanded ? null : s.id)}>
              <div>
                <div style={{ fontWeight: 500 }}>{s.name}</div>
                <div className="tag">{s.items.length} offene Rechnung{s.items.length !== 1 ? "en" : ""}</div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <span className="disp" style={{ color: "var(--clay)" }}>{fmtEUR(s.total)}</span>
                <span className="tag">{expanded ? "▲" : "▼"}</span>
              </div>
            </button>
            {expanded && (
              <div style={{ marginTop: 10 }}>
                <div className="net-divider" style={{ margin: "0 0 10px" }} />
                <div className="col" style={{ gap: 8 }}>
                  {s.items.map((it, idx) => (
                    <div key={idx} className="row">
                      <span style={{ fontSize: 14 }}>{it.groupName} — {it.period}</span>
                      <div className="gap2" style={{ alignItems: "center" }}>
                        <span className="disp" style={{ whiteSpace: "nowrap" }}>{fmtEUR(it.amount)}</span>
                        <button className="pill" style={{ fontSize: 11, padding: "4px 8px" }} onClick={() => onTogglePaid(it.invoiceId, it.lineIndex, true)}>
                          ✓ als bezahlt markieren
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}

      <div className="net-divider" />
      <div className="disp" style={{ fontSize: 18, marginBottom: 4 }}>Schüler-Übersicht</div>
      <div className="tag" style={{ marginBottom: 12 }}>Trainings, Kosten, bezahlt und offen — über alle Rechnungen hinweg (unabhängig von Anwesenheit, außer bei Ferientraining).</div>
      {overviewStudents.length === 0 && <div className="empty">Noch keine Rechnungen erstellt.</div>}
      {overviewStudents.map((s) => {
        const open = s.cost - s.paid;
        const expanded = expandedOverviewId === s.id;
        return (
          <div key={s.id} className="card" style={{ marginBottom: 8 }}>
            <button className="row" style={{ width: "100%", background: "none", border: "none", cursor: "pointer", textAlign: "left" }} onClick={() => setExpandedOverviewId(expanded ? null : s.id)}>
              <div>
                <div style={{ fontWeight: 500 }}>{s.name}</div>
                <div className="tag">{s.trainings} Trainings · {fmtEUR(s.cost)} gesamt</div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 13, color: "var(--paid-green)" }}>{fmtEUR(s.paid)} bezahlt</div>
                  <div style={{ fontSize: 13, color: open > 0.005 ? "var(--clay)" : "var(--paid-green)" }}>{fmtEUR(open)} offen</div>
                </div>
                <span className="tag">{expanded ? "▲" : "▼"}</span>
              </div>
            </button>
            {expanded && (
              <div style={{ marginTop: 10 }}>
                <div className="net-divider" style={{ margin: "0 0 10px" }} />
                <div className="col" style={{ gap: 8 }}>
                  {s.items.map((it, idx) => (
                    <div key={idx} className="row">
                      <span style={{ fontSize: 14 }}>{it.groupName} — {it.period} · {it.trainings} Trainings</span>
                      <div className="gap2" style={{ alignItems: "center" }}>
                        <span style={{ fontSize: 13, whiteSpace: "nowrap" }}>{fmtEUR(it.amount)}</span>
                        <button className="pill" style={{ fontSize: 11, padding: "4px 8px", borderColor: it.paid ? "var(--paid-green)" : "var(--line)", color: it.paid ? "var(--paid-green)" : "var(--chalk-dim)" }}
                          onClick={() => onTogglePaid(it.invoiceId, it.lineIndex, !it.paid)}>
                          {it.paid ? "✓ bezahlt" : "offen"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

}

function loadLogo(ownerId) {
  const settings = ownerSettings(ownerId);
  return { logoUrl: settings.logo || LOGO_DATA_URL, logoAspect: settings.logoAspect || 249 / 500 };
}

function downloadInvoicePdf(inv, biller) {
  const layout = ownerSettings(inv.owner_id).layout;
  const run = layout === "table" ? downloadInvoicePdfTable : downloadInvoicePdfLetter;
  run(inv, biller).catch((err) => {
    console.error("PDF-Erstellung fehlgeschlagen:", err);
    alert("Die PDF konnte nicht erstellt werden. Bitte Konsole (F12) prüfen oder erneut versuchen.");
  });
}

function downloadInvoicePdfLetter(inv, biller) {
  return import("jspdf").then(async ({ jsPDF }) => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const pageWidth = 210;
    const center = pageWidth / 2;
    const dates = inv.dates || [];
    let y = 48;
    const isMultiMonth = periodLabel(inv).includes("–");

    const { logoUrl, logoAspect } = loadLogo(inv.owner_id);
    const logoWidth = 70;
    const logoHeight = logoWidth * logoAspect;
    doc.addImage(logoUrl, "PNG", pageWidth - 20 - logoWidth, 14, logoWidth, logoHeight);

    doc.setFont("helvetica", "normal"); doc.setFontSize(12);
    doc.text("Hallöchen,", 20, y); y += 12;

    const introText = isMultiMonth
      ? `im Zeitraum ${periodLabel(inv)} fanden ${dates.length} Trainingseinheiten statt, und zwar am`
      : `im Monat ${MONTHS[inv.month_idx]} ${inv.year} fanden ${dates.length} Trainingseinheiten statt, und zwar am`;
    const introLines = doc.splitTextToSize(introText, 170);
    doc.text(introLines, 20, y); y += introLines.length * 6 + 4;

    let lastMonthKey = null;
    dates.forEach((d) => {
      const monthKey = `${d.year}-${d.monthIdx}`;
      if (isMultiMonth && monthKey !== lastMonthKey) {
        doc.setFont("helvetica", "bold");
        doc.text(`${MONTHS[d.monthIdx]} ${d.year}:`, 24, y); y += 7;
        doc.setFont("helvetica", "normal");
        lastMonthKey = monthKey;
      }
      const suffix = dateSuffix(d);
      doc.text(`•  ${dateLabel(d.dateIso)}${suffix}`, 26, y);
      y += 7;
    });
    doc.text("statt.", 20, y); y += 12;

    const groupSizeText = inv.is_individual ? "Es handelt sich um ein Einzeltraining." : `Es handelt sich um eine ${inv.student_count ?? (inv.students || []).length}er Gruppe.`;
    doc.text(groupSizeText, 20, y); y += 12;

    if ((inv.injury_notes || []).length > 0) {
      inv.injury_notes.forEach((line) => {
        doc.text(line, 20, y, { maxWidth: 170 });
        y += 12;
      });
    }

    const costLine = isMultiMonth
      ? `Die Kosten für den Zeitraum ${periodLabel(inv)} belaufen sich auf:`
      : `Die Kosten für den Monat ${MONTHS[inv.month_idx]} belaufen sich auf:`;
    doc.text(costLine, 20, y); y += 12;

    doc.setFont("helvetica", "italic");
    (inv.students || []).forEach((s) => {
      const line = `${s.name}: ${s.formula} = ${fmtEUR(s.total)}`;
      doc.text(line, center, y, { align: "center" });
      y += 9;
    });
    doc.setFont("helvetica", "normal");
    y += 8;

    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((biller?.paymentInfo || "").trim());
    const payLine = biller?.paymentInfo
      ? (isEmail
          ? `Bitte nehmt das Geld beim nächsten Training mit oder sendet es mir per PayPal an: ${biller.paymentInfo}`
          : `Bitte nehmt das Geld beim nächsten Training mit oder überweist es an: ${biller.paymentInfo}`)
      : "Bitte nehmt das Geld beim nächsten Training mit oder überweist es zeitnah.";
    doc.text(payLine, 20, y, { maxWidth: 170 }); y += 16;

    doc.text("Viele Grüße und ein Dankeschön", 20, y); y += 14;
    if (biller?.name) doc.text(biller.name, 20, y);

    doc.save(`Rechnung_${(inv.group_name || "").replace(/\s+/g, "_")}_${invoiceFilenameSuffix(inv)}.pdf`);
  });
}

function invoiceFilenameSuffix(inv) {
  const toM = inv.to_month_idx ?? inv.month_idx;
  const toY = inv.to_year ?? inv.year;
  return (toY === inv.year && toM === inv.month_idx) ? `${MONTHS[inv.month_idx]}_${inv.year}` : `${MONTHS[inv.month_idx]}${inv.year}-${MONTHS[toM]}${toY}`;
}

function downloadInvoicePdfTable(inv, biller) {
  return import("jspdf").then(async ({ jsPDF }) => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const pageWidth = 210;
    const left = 20, right = 190;
    // Ferientermine ohne Teilnehmer (niemand da) tauchen erst gar nicht in der Tabelle auf.
    const dates = (inv.dates || []).filter((d) => !(d.holiday && (!d.participants || d.participants.length === 0)));

    const { logoUrl, logoAspect } = loadLogo(inv.owner_id);
    const logoWidth = 55;
    const logoHeight = logoWidth * logoAspect;
    doc.addImage(logoUrl, "PNG", pageWidth - 12 - logoWidth, 8, logoWidth, logoHeight);

    doc.setFont("helvetica", "normal"); doc.setFontSize(11);
    doc.text(`Gruppe: ${inv.group_name}`, left, 20);

    doc.setFont("helvetica", "bold"); doc.setFontSize(16);
    const title = `Tennis Training ${periodLabel(inv)}`;
    const titleWidth = doc.getTextWidth(title);
    const titleX = (pageWidth - titleWidth) / 2;
    doc.text(title, titleX, 46);
    doc.setLineWidth(0.4);
    doc.line(titleX, 48, titleX + titleWidth, 48);

    let y = 62;
    doc.setFont("helvetica", "normal"); doc.setFontSize(12);
    doc.text("Hallo liebe Eltern,", left, y); y += 9;
    doc.text(`hier sind die Kosten für das Training im ${periodLabel(inv)} aufgelistet:`, left, y, { maxWidth: 170 }); y += 12;

    if ((inv.injury_notes || []).length > 0) {
      inv.injury_notes.forEach((line) => {
        doc.setFontSize(10);
        doc.text(line, left, y, { maxWidth: 170 });
        y += 8;
      });
      doc.setFontSize(12);
      y += 2;
    }

    // Tabelle: Termine | Teilnehmer | Kosten
    const colX = [left, left + 45, left + 120];
    const colW = [45, 75, right - (left + 120)];
    const rowStartY = y;
    const headerH = 10;

    doc.setFillColor(15, 75, 17); // Grün wie im Logo
    doc.rect(left, y, right - left, headerH, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(11);
    doc.setTextColor(255, 255, 255);
    doc.text("Termine:", colX[0] + 2, y + 6.5);
    doc.text("Teilnehmer:", colX[1] + 2, y + 6.5);
    doc.text("Kosten:", colX[2] + 2, y + 6.5);
    doc.setTextColor(0, 0, 0);
    y += headerH;

    doc.setFont("helvetica", "normal"); doc.setFontSize(10);

    // Erst für jeden Termin ermitteln, wie viel Höhe er braucht (Teilnehmer + Hinweistext),
    // dann die größte davon einheitlich für ALLE Zeilen verwenden — sonst wirken die Zeilen
    // uneinheitlich groß, je nachdem wie viel Inhalt gerade in einer Zeile steckt.
    const rowsPerDate = dates.map((d) => {
      const participants = d.participants || [];
      const rows = participants.length > 0 ? participants : [{ name: "—", amount: null }];
      const suffix = dateSuffixNoNames(d).trim();
      doc.setFontSize(8);
      const suffixLines = suffix ? doc.splitTextToSize(suffix, colW[0] - 4) : [];
      doc.setFontSize(10);
      const namesHeight = rows.length * 5.5 + 3;
      const dateColHeight = 6 + (suffixLines.length ? 4 + suffixLines.length * 3.2 : 0) + 2;
      return { rows, suffixLines, rowH: Math.max(9, namesHeight, dateColHeight) };
    });
    const uniformRowH = Math.max(9, ...rowsPerDate.map((r) => r.rowH));

    dates.forEach((d, idx) => {
      const { rows, suffixLines } = rowsPerDate[idx];
      const rowH = uniformRowH;

      if (idx % 2 === 1) {
        doc.setFillColor(232, 250, 213);
        doc.rect(left, y, right - left, rowH, "F");
      }
      doc.setFont("helvetica", "bold");
      doc.text(dateLabel(d.dateIso), colX[0] + 2, y + 6);
      doc.setFont("helvetica", "normal");
      if (suffixLines.length) {
        doc.setFontSize(8);
        doc.text(suffixLines, colX[0] + 2, y + 6 + 3.6, { lineHeightFactor: 1.15 });
        doc.setFontSize(10);
      }
      rows.forEach((p, i) => {
        doc.text(p.name, colX[1] + 2, y + 6 + i * 5.5);
        doc.text(p.amount != null ? fmtEUR(p.amount) : "—", colX[2] + 2, y + 6 + i * 5.5);
      });
      y += rowH;
    });

    // Fußzeile: pro Schüler die Gesamtsumme für den Zeitraum
    const students = inv.students || [];
    const lineH = 7;
    const totalRowH = students.length * lineH + 6;
    doc.setFillColor(15, 75, 17);
    doc.rect(left, y, right - left, totalRowH, "F");
    doc.setTextColor(255, 255, 255);

    doc.setFont("helvetica", "normal"); doc.setFontSize(11);
    let sy = y + 8;
    students.forEach((s) => {
      doc.text(s.name, colX[1] + 2, sy);
      doc.text(fmtEUR(s.total), colX[2] + 2, sy);
      sy += lineH;
    });
    y += totalRowH;

    doc.setDrawColor(120);
    doc.rect(left, rowStartY, right - left, y - rowStartY);
    doc.setTextColor(0, 0, 0);
    y += 14;

    doc.setFont("helvetica", "normal"); doc.setFontSize(12);
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((biller?.paymentInfo || "").trim());
    const payLine = biller?.paymentInfo
      ? (isEmail
          ? `Bitte bringt das Geld bei der nächsten Trainingseinheit passend mit, oder sendet es per PayPal an: ${biller.paymentInfo} :)`
          : `Bitte bringt das Geld bei der nächsten Trainingseinheit passend mit, oder überweist es an: ${biller.paymentInfo} :)`)
      : "Bitte bringt das Geld bei der nächsten Trainingseinheit passend mit :)";
    doc.text(payLine, left, y, { maxWidth: 170 }); y += 16;

    doc.text("Viele Grüße", left, y); y += 9;
    if (biller?.name) doc.text(biller.name, left, y);

    doc.save(`Rechnung_${(inv.group_name || "").replace(/\s+/g, "_")}_${invoiceFilenameSuffix(inv)}.pdf`);
  });
}
