import crypto from "node:crypto";
import Database from "better-sqlite3";

const db = new Database("db/freeresources.db");
db.pragma("foreign_keys = ON");

const AKTU = db.prepare("SELECT id FROM universities WHERE short_name='AKTU'").get()?.id;
const BTECH = db.prepare("SELECT id FROM programmes WHERE short_name='B.Tech'").get()?.id;
const CSE = db.prepare("SELECT id FROM branches WHERE slug='aktu-btech-cse'").get()?.id;

if (!AKTU || !BTECH || !CSE) {
  console.error("Missing base AKTU/B.Tech/CSE records");
  process.exit(1);
}

const subjects = [
  { code: "BCS301", name: "Data Structures", sem: 3, units: [
    "Introduction, algorithms and complexity; ADTs, arrays, sparse matrices, linked lists",
    "Stacks and queues; recursion and iteration",
    "Searching, hashing and collision resolution; sorting methods",
    "Trees: traversals, BST, threaded trees, Huffman, AVL, B-trees, heaps",
    "Graphs: representations, traversal, spanning trees, Prim/Kruskal, shortest paths",
  ]},
  { code: "BCS302", name: "Computer Organization and Architecture", sem: 3, units: [
    "Digital system functional units, buses, registers, processor organization, addressing modes",
    "ALU: adders, multiplication/division, floating-point, IEEE format",
    "Control unit, instruction cycle, micro-operations, RISC, pipelining, hardwired/microprogrammed control",
    "Memory hierarchy, RAM/ROM, cache, auxiliary and virtual memory",
    "Input/output organization and interfaces",
  ]},
  { code: "BCS303", name: "Discrete Structures and Theory of Logic", sem: 3, units: [
    "Set theory, relations, POSETs, lattices",
    "Functions, growth of functions, Boolean algebra",
    "Propositional and predicate logic, truth tables, inference",
    "Algebraic structures: groups, subgroups, rings, fields",
    "Graphs and graph properties; combinatorics and counting",
  ]},
  { code: "BAS303", name: "Mathematics-IV", sem: 3, elective: true, units: [
    "Partial differential equations",
    "Applications of PDEs / Fourier methods",
    "Statistical techniques",
    "Probability and distributions",
    "Statistical inference and hypothesis testing",
  ]},
  { code: "BVE301", name: "Universal Human Values and Professional Ethics", sem: 3, elective: true, units: [
    "Value education",
    "Harmony in the human being",
    "Family and society",
    "Nature and existence",
    "Professional ethics",
  ]},
  { code: "BAS301", name: "Technical Communication", sem: 3, elective: true, units: [
    "Communication and voice dynamics",
    "Career communication",
    "Presentation skills",
    "Leadership development",
    "Digital communication and personality",
  ]},
  { code: "BCC301", name: "Cyber Security", sem: 3, elective: true, units: [
    "Cybercrime",
    "Mobile and wireless device risks",
    "Attack tools and methods",
    "Computer forensics",
    "Security policies and cyber law",
  ]},
  { code: "BCC302", name: "Python Programming", sem: 3, elective: true, units: [
    "Python basics",
    "Flow control",
    "Complex data types and functions",
    "File operations",
    "Packages and GUI programming",
  ]},
  { code: "BOE310", name: "Digital Electronics", sem: 3, elective: true, units: [
    "Number systems and codes",
    "Boolean algebra and logic gates",
    "Combinational circuits",
    "Sequential circuits and flip-flops",
    "Memory and programmable logic",
  ]},
];

const labSubjects = [
  { code: "BCS351", name: "Data Structures Lab", sem: 3 },
  { code: "BCS352", name: "Computer Organization and Architecture Lab", sem: 3 },
  { code: "BCS353", name: "Web Designing Workshop", sem: 3 },
  { code: "BCC351", name: "Internship Assessment / Mini Project", sem: 3 },
];

function getOrCreateSubject(s) {
  const existing = db.prepare("SELECT id FROM subjects WHERE university_id=? AND programme_id=? AND code=? AND semester=?").get(AKTU, BTECH, s.code, s.sem);
  if (existing) return existing.id;
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO subjects (id, slug, name, code, university_id, programme_id, branch_id, semester, status) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(id, `${s.code.toLowerCase()}-aktu-sem${s.sem}`, s.name, s.code, AKTU, BTECH, CSE, s.sem, "published");
  return id;
}

const subjectIdByCode = {};
for (const s of subjects) {
  subjectIdByCode[s.code] = getOrCreateSubject(s);
}
for (const l of labSubjects) {
  subjectIdByCode[l.code] = getOrCreateSubject({ ...l, units: [] });
}

// Curriculum
let curriculumId = db.prepare("SELECT id FROM curricula WHERE university_id=? AND programme_id=? AND branch_id=? AND scheme_label=?").get(AKTU, BTECH, CSE, "B.Tech CSE 2023-24")?.id;
if (!curriculumId) {
  curriculumId = crypto.randomUUID();
  db.prepare(`INSERT INTO curricula (id, university_id, programme_id, branch_id, scheme_label, scheme_year, status) VALUES (?,?,?,?,?,?,?)`)
    .run(curriculumId, AKTU, BTECH, CSE, "B.Tech CSE 2023-24", 2023, "active");
}

// curriculum_subjects mapping
const allSubjects = [...subjects, ...labSubjects];
for (let i = 0; i < allSubjects.length; i++) {
  const s = allSubjects[i];
  const sid = subjectIdByCode[s.code];
  const exists = db.prepare("SELECT id FROM curriculum_subjects WHERE curriculum_id=? AND subject_id=? AND semester=?").get(curriculumId, sid, s.sem);
  if (!exists) {
    db.prepare(`INSERT INTO curriculum_subjects (id, curriculum_id, subject_id, semester, sequence, is_elective) VALUES (?,?,?,?,?,?)`)
      .run(crypto.randomUUID(), curriculumId, sid, s.sem, i, s.elective ? 1 : 0);
  }
}

// syllabus versions + units
for (const s of subjects) {
  const sid = subjectIdByCode[s.code];
  let svId = db.prepare("SELECT id FROM syllabus_versions WHERE curriculum_id=? AND subject_id=? AND version_label=?").get(curriculumId, sid, "2023-24")?.id;
  if (!svId) {
    svId = crypto.randomUUID();
    db.prepare(`INSERT INTO syllabus_versions (id, curriculum_id, subject_id, version_label, academic_year, regulation, status, notes) VALUES (?,?,?,?,?,?,?,?)`)
      .run(svId, curriculumId, sid, "2023-24", "2023-24", "AKTU 2023-24 scheme", "verified", "Seeded from verified AKTU 2023-24 scheme");
  }
  // units
  const existingUnits = db.prepare("SELECT COUNT(*) AS c FROM syllabus_units WHERE syllabus_version_id=?").get(svId).c;
  if (existingUnits === 0) {
    s.units.forEach((t, idx) => {
      db.prepare(`INSERT INTO syllabus_units (id, syllabus_version_id, subject_id, unit_no, title, topics) VALUES (?,?,?,?,?,?)`)
        .run(crypto.randomUUID(), svId, sid, idx + 1, `Unit ${idx + 1}`, t);
    });
  }
}

console.log("Seeded AKTU Sem 3. Subjects:", allSubjects.length);
console.log("Curriculum:", curriculumId);
db.close();