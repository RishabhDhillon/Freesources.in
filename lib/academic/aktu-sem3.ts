/**
 * AKTU B.Tech CSE Semester III — verified 2023-24 scheme.
 *
 * Source of truth for seeding and for self-made content generation. Every
 * subject code, credit value, theory/practical split and theory unit list below
 * is transcribed from the official AKTU evaluation scheme and syllabus
 * (`B.Tech_2nd_Yr_CSE_v3.pdf`, effective session 2023-24), cross-checked against
 * the AKTU syllabus mirror that reproduces that PDF unit by unit.
 *
 * Two things are deliberately NOT here:
 *
 *  - Subjects whose unit lists were not verified in this pass (BAS303
 *    Mathematics-IV, BVE301 Universal Human Values, BAS301 Technical
 *    Communication). They exist in the scheme as choices; seeding them with
 *    invented units would be worse than leaving them out, so they are declared
 *    in `UNVERIFIED_CHOICES` below and reported to the operator.
 *  - "Verbal Ability", "Coding Workshop" and "AWS Lab". Those names do not
 *    appear in this scheme; they belong to later NEP revisions. They are not
 *    invented into the semester.
 *
 * Practical subjects are real units of the scheme, but AKTU publishes them as
 * experiment lists rather than five numbered units. Their units below are
 * grouped from the corresponding theory units and are marked
 * `unitBasis: "practical-outline"` so nothing is passed off as an official
 * unit division.
 */

export type UnitBasis = "official-syllabus" | "practical-outline";

export type SyllabusUnit = {
  unitNo: number;
  title: string;
  /** Official topic list, condensed but faithful to the PDF wording. */
  topics: string;
};

export type SheetKind = "one-page-notes" | "formula-sheet" | "key-concept-sheet";

export type SyllabusSubject = {
  code: string;
  name: string;
  /** Theory or practical, exactly as the evaluation scheme classifies it. */
  type: "theory" | "practical";
  credits: number;
  /** Core, elective pair, open elective or project. */
  category: "core" | "elective" | "open-elective" | "project";
  /** Which scheme slot this fills, for honest "one of" display. */
  slot: string;
  /** Numeric subjects get a formula sheet; conceptual ones a key-concept sheet. */
  sheetKind: Exclude<SheetKind, "one-page-notes">;
  units: SyllabusUnit[];
  unitBasis: UnitBasis;
  source: string;
};

const CSE_PDF =
  "https://fms.aktu.ac.in/Resources/aktu/pdf/syllabus/Syllabus2324/B.Tech_2nd_Yr_CSE_v3.pdf";
const OE_PDF =
  "https://fms.aktu.ac.in/Resources/aktu/pdf/syllabus/Syllabus2324/Open_Elective_BTech_2nd_Yr_2023_24_v2.pdf";

export const AKTU_SCHEME_LABEL = "B.Tech CSE 2023-24";
export const AKTU_SCHEME_YEAR = 2023;

export const AKTU_CSE_SEM3_SUBJECTS: SyllabusSubject[] = [
  {
    code: "BCS301",
    name: "Data Structure",
    type: "theory",
    credits: 4,
    category: "core",
    slot: "Core",
    sheetKind: "formula-sheet",
    unitBasis: "official-syllabus",
    source: CSE_PDF,
    units: [
      {
        unitNo: 1,
        title: "Introduction, Arrays and Linked Lists",
        topics:
          "Basic terminology, elementary data organization, built-in data types in C. Algorithm, efficiency of an algorithm, time and space complexity, asymptotic notations (Big Oh, Big Theta, Big Omega), time-space trade-off. Abstract Data Types. Arrays: single and multidimensional, row-major and column-major representation, index formula derivation for 1-D/2-D/3-D/n-D, sparse matrices and their representations. Linked lists: array and pointer implementations of singly, doubly and circularly linked lists, insertion, deletion, traversal, polynomial representation and addition/subtraction/multiplication of single- and two-variable polynomials.",
      },
      {
        unitNo: 2,
        title: "Stacks, Recursion and Queues",
        topics:
          "Stack ADT, push and pop, array and linked implementation in C, applications: prefix and postfix expressions, evaluation of postfix. Iteration and recursion, principles of recursion, tail recursion, removal of recursion, problem solving with recursion (binary search, Fibonacci, Towers of Hanoi), trade-offs between iteration and recursion. Queues: create, add, delete, full and empty conditions, circular queues, array and linked implementation, dequeue and priority queue.",
      },
      {
        unitNo: 3,
        title: "Searching, Hashing and Sorting",
        topics:
          "Searching: sequential search, index sequential search, binary search. Hashing and collision resolution techniques. Sorting: insertion sort, selection sort, bubble sort, quick sort, merge sort, heap sort and radix sort.",
      },
      {
        unitNo: 4,
        title: "Trees",
        topics:
          "Tree terminology, binary trees, array and linked representation, binary search tree, strictly binary tree, complete binary tree, extended binary tree. Traversals: inorder, preorder, postorder; constructing a binary tree from given traversals. Insertion, deletion, searching and modification in a BST. Threaded binary trees and their traversal. Huffman coding using a binary tree. AVL tree, B-tree and binary heaps: concepts and basic operations.",
      },
      {
        unitNo: 5,
        title: "Graphs",
        topics:
          "Graph terminology, representations: adjacency matrix, adjacency list. Traversal: depth first search and breadth first search, connected components, spanning trees, minimum cost spanning trees (Prim and Kruskal). Transitive closure and shortest paths: Warshall and Dijkstra algorithms.",
      },
    ],
  },
  {
    code: "BCS302",
    name: "Computer Organization and Architecture",
    type: "theory",
    credits: 4,
    category: "core",
    slot: "Core",
    sheetKind: "formula-sheet",
    unitBasis: "official-syllabus",
    source: CSE_PDF,
    units: [
      {
        unitNo: 1,
        title: "Introduction to Digital Systems and Processor Organization",
        topics:
          "Functional units of a digital system and their interconnections, buses, bus architecture, types of buses and bus arbitration, register/bus/memory transfer. Processor organization, general register organization, stack organization and addressing modes.",
      },
      {
        unitNo: 2,
        title: "Arithmetic and Logic Unit",
        topics:
          "Look-ahead carry adders. Multiplication: signed operand multiplication, Booth's algorithm, array multiplier. Division and logic operations. Floating-point arithmetic, ALU design, IEEE standard for floating-point numbers.",
      },
      {
        unitNo: 3,
        title: "Control Unit",
        topics:
          "Instruction types and formats, instruction cycles and sub-cycles (fetch, execute), micro-operations, execution of a complete instruction. Program control, Reduced Instruction Set Computer, pipelining. Hardwired and microprogrammed control, microprogram sequencing, horizontal and vertical microprogramming.",
      },
      {
        unitNo: 4,
        title: "Memory Organization",
        topics:
          "Memory concept and hierarchy, semiconductor RAM memories, 2D and 2½D memory organization, ROM memories. Cache memories: design issues and performance, address mapping and replacement. Auxiliary memory: magnetic disk, magnetic tape, optical disks. Virtual memory: concept and implementation.",
      },
      {
        unitNo: 5,
        title: "Input / Output Organization",
        topics:
          "Peripheral devices, I/O interface, I/O ports. Interrupts: interrupt hardware, types of interrupts and exceptions. Modes of data transfer: programmed I/O, interrupt-initiated I/O and Direct Memory Access, I/O channels and processors. Serial communication: synchronous and asynchronous, standard communication interfaces.",
      },
    ],
  },
  {
    code: "BCS303",
    name: "Discrete Structures and Theory of Logic",
    type: "theory",
    credits: 3,
    category: "core",
    slot: "Core",
    sheetKind: "formula-sheet",
    unitBasis: "official-syllabus",
    source: CSE_PDF,
    units: [
      {
        unitNo: 1,
        title: "Set Theory and Relations",
        topics:
          "Introduction, combination of sets. Relations: definition, operations on relations, properties of relations, composite relations, equality of relations, recursive definition of a relation, order of relations. POSET and lattices: Hasse diagram, POSET, definition and properties of lattices — bounded, complemented, distributive, modular and complete lattice.",
      },
      {
        unitNo: 2,
        title: "Functions and Boolean Algebra",
        topics:
          "Functions: definition, classification and operations on functions, growth of functions. Boolean algebra: introduction, axioms and theorems, algebraic manipulation of Boolean expressions, simplification of Boolean functions, Karnaugh maps.",
      },
      {
        unitNo: 3,
        title: "Theory of Logics",
        topics:
          "Proposition, truth tables, tautology, satisfiability, contradiction, algebra of propositions, theory of inference. Predicate logic: first-order predicate, well-formed formulae of predicate logic, quantifiers, inference theory of predicate logic.",
      },
      {
        unitNo: 4,
        title: "Algebraic Structures",
        topics:
          "Definition, groups, subgroups and their order, cyclic groups, cosets, Lagrange's theorem, normal subgroups, permutation and symmetric groups, group homomorphisms, definition and elementary properties of rings and fields.",
      },
      {
        unitNo: 5,
        title: "Graphs and Combinatorics",
        topics:
          "Graph definition and terminology, representation of graphs, multigraphs, bipartite graphs, planar graphs, isomorphism and homeomorphism of graphs, Euler and Hamiltonian paths, graph colouring. Combinatorics: introduction, counting techniques, pigeonhole principle.",
      },
    ],
  },
  {
    code: "BOE310",
    name: "Digital Electronics",
    type: "theory",
    credits: 4,
    category: "open-elective",
    slot: "Science Based Open Elective (BOE3**)",
    sheetKind: "formula-sheet",
    unitBasis: "official-syllabus",
    source: OE_PDF,
    units: [
      {
        unitNo: 1,
        title: "Digital System and Binary Numbers",
        topics:
          "Number systems and arithmetic, signed binary numbers, binary codes and code conversion. Boolean algebra review and De Morgan's theorem, SOP and POS forms, canonical forms, Karnaugh maps up to five variables, don't-care conditions, POS simplification, NAND and NOR implementation, Quine–McCluskey (tabular) method.",
      },
      {
        unitNo: 2,
        title: "Combinational Logic",
        topics:
          "MSI devices: magnitude comparator, multiplexers, demultiplexers, decoders, encoders, multiplexed display. Half and full adders, subtractors, serial and parallel adders, BCD adder.",
      },
      {
        unitNo: 3,
        title: "Sequential Logic and its Applications",
        topics:
          "Storage elements: latches and flip-flops, characteristic equations of flip-flops, flip-flop conversion, shift registers, ripple counters, synchronous counters, Johnson and ring counters.",
      },
      {
        unitNo: 4,
        title: "Synchronous and Asynchronous Sequential Circuits",
        topics:
          "Analysis of clocked sequential circuits, state machine design, state reduction and assignment, design procedure. Analysis of asynchronous sequential circuits, circuits with latches, design procedure, reduction of state and flow table, race-free state assignment, hazards.",
      },
      {
        unitNo: 5,
        title: "Memory and Programmable Logic Devices",
        topics:
          "Digital logic families: DTL, DCTL, TTL, ECL, CMOS; fan-out, fan-in, noise margin. RAM, ROM, PLA, PAL; circuits of logic families, interfacing digital logic families, circuit implementation using ROM, PLA and PAL.",
      },
    ],
  },
  {
    code: "BCC302",
    name: "Python Programming",
    type: "theory",
    credits: 2,
    category: "elective",
    slot: "Cyber Security / Python Programming",
    sheetKind: "key-concept-sheet",
    unitBasis: "official-syllabus",
    source: CSE_PDF,
    units: [
      {
        unitNo: 1,
        title: "Introduction to Python",
        topics:
          "Python variables, basic operators, understanding Python blocks, Python data types, declaring and using numeric data types (int, float).",
      },
      {
        unitNo: 2,
        title: "Python Program Flow Control",
        topics:
          "Conditional blocks: if, else, elif. Simple for loops, for loops over ranges, strings, lists and dictionaries. while loops. Loop manipulation with pass, continue, break and else. Programming using conditional and loop blocks.",
      },
      {
        unitNo: 3,
        title: "Python Complex Data Types",
        topics:
          "Strings and string operations, lists and list slicing, tuples. String, list and dictionary manipulation, in-built functions. Python functions and organising code using functions.",
      },
      {
        unitNo: 4,
        title: "Python File Operations",
        topics:
          "Reading and writing files, read(), readline(), readlines(), write() and writelines(), manipulating the file pointer with seek(), programming using file operations.",
      },
      {
        unitNo: 5,
        title: "Python Packages and GUI Programming",
        topics:
          "Programs using built-in functions of packages such as matplotlib, numpy and pandas. GUI programming: Tkinter introduction, Tkinter with Python, Tk widgets, Tkinter examples, Python programming with an IDE.",
      },
    ],
  },
  {
    code: "BCC301",
    name: "Cyber Security",
    type: "theory",
    credits: 2,
    category: "elective",
    slot: "Cyber Security / Python Programming",
    sheetKind: "key-concept-sheet",
    unitBasis: "official-syllabus",
    source: CSE_PDF,
    units: [
      {
        unitNo: 1,
        title: "Introduction to Cyber Crime",
        topics:
          "Cybercrime: definition and origins, information security, who cybercriminals are, classifications of cybercrimes, a global perspective, the cybercrime era: survival mantra for netizens. Cyber offences: how criminals plan attacks, social engineering, cyber stalking, cybercafés and cybercrimes, botnets, attack vectors.",
      },
      {
        unitNo: 2,
        title: "Cyber Crime on Mobile and Wireless Devices",
        topics:
          "Proliferation of mobile and wireless devices, trends in mobility, credit card frauds in the mobile era, security challenges posed by mobile devices, registry settings, authentication service security, attacks on mobile phones, security implications for organisations, organisational measures and security policies for mobile computing.",
      },
      {
        unitNo: 3,
        title: "Tools and Methods Used in Cybercrime",
        topics:
          "Proxy servers and anonymizers, phishing, password cracking, keyloggers and spyware, viruses and worms, Trojan horses and backdoors, steganography, DoS and DDoS attacks, SQL injection, buffer overflow, attacks on wireless networks. Phishing and identity theft.",
      },
      {
        unitNo: 4,
        title: "Understanding Computer Forensics",
        topics:
          "Digital forensics science, the need for computer forensics, cyber forensics and digital evidence, forensic analysis of e-mail, the digital forensics life cycle, chain of custody, network forensics, approaching a computer forensics investigation, forensics and social networking sites, challenges in computer forensics.",
      },
      {
        unitNo: 5,
        title: "Security Policies and Cyber Laws",
        topics:
          "Need for an information security policy, introduction to Indian cyber law, objective and scope of the Digital Personal Data Protection Act 2023, intellectual property issues, overview of intellectual property legislation in India: patents, copyright and trademarks.",
      },
    ],
  },
  {
    code: "BCS351",
    name: "Data Structure Lab",
    type: "practical",
    credits: 1,
    category: "core",
    slot: "Core lab",
    sheetKind: "key-concept-sheet",
    unitBasis: "practical-outline",
    source: CSE_PDF,
    units: [
      {
        unitNo: 1,
        title: "Arrays, Strings and Linked Lists (practical)",
        topics:
          "Implement array insertion, deletion and traversal; matrix transpose and sparse matrix representation; singly, doubly and circular linked list operations; polynomial addition using linked lists.",
      },
      {
        unitNo: 2,
        title: "Stacks, Queues and Recursion (practical)",
        topics:
          "Stack using array and linked list; infix to postfix conversion and postfix evaluation; queue, circular queue, dequeue and priority queue; recursive implementations of factorial, Fibonacci, binary search and Towers of Hanoi.",
      },
      {
        unitNo: 3,
        title: "Searching, Hashing and Sorting (practical)",
        topics: "Linear and binary search; hash table with collision handling; insertion, selection, bubble, quick, merge and heap sort with comparison counts.",
      },
      {
        unitNo: 4,
        title: "Trees (practical)",
        topics: "Binary search tree insertion, deletion and search; inorder, preorder and postorder traversal; height and leaf count; Huffman coding.",
      },
      {
        unitNo: 5,
        title: "Graphs (practical)",
        topics: "Adjacency matrix and adjacency list; BFS and DFS; Prim's and Kruskal's minimum spanning tree; Dijkstra's shortest path.",
      },
    ],
  },
  {
    code: "BCS352",
    name: "Computer Organization and Architecture Lab",
    type: "practical",
    credits: 1,
    category: "core",
    slot: "Core lab",
    sheetKind: "key-concept-sheet",
    unitBasis: "practical-outline",
    source: CSE_PDF,
    units: [
      {
        unitNo: 1,
        title: "Adders, Subtractors and ALU (practical)",
        topics: "Half and full adder, ripple carry and look-ahead carry adder, 2's complement subtractor, 4-bit ALU using logic gates.",
      },
      {
        unitNo: 2,
        title: "Combinational Building Blocks (practical)",
        topics: "Multiplexer, demultiplexer, decoder, encoder, magnitude comparator and BCD adder implementations.",
      },
      {
        unitNo: 3,
        title: "Sequential Circuits (practical)",
        topics: "SR, JK, D and T flip-flops; shift register; ripple and synchronous counters; Johnson and ring counters.",
      },
      {
        unitNo: 4,
        title: "Memory and Bus Transfer (practical)",
        topics: "Register and bus transfer simulation, RAM/ROM behaviour, cache mapping demonstration.",
      },
      {
        unitNo: 5,
        title: "Instruction Execution and I/O (practical)",
        topics: "Instruction cycle simulation, addressing modes, programmed I/O versus interrupt-driven I/O and DMA flow.",
      },
    ],
  },
  {
    code: "BCS353",
    name: "Web Designing Workshop",
    type: "practical",
    credits: 1,
    category: "core",
    slot: "Workshop",
    sheetKind: "key-concept-sheet",
    unitBasis: "practical-outline",
    source: CSE_PDF,
    units: [
      {
        unitNo: 1,
        title: "HTML Structure and Semantics (practical)",
        topics: "Document structure, headings, lists, tables, links, images, semantic elements and accessible forms.",
      },
      {
        unitNo: 2,
        title: "CSS Layout and Styling (practical)",
        topics: "Selectors, box model, colours and typography, flexbox, grid, responsive media queries.",
      },
      {
        unitNo: 3,
        title: "JavaScript Fundamentals (practical)",
        topics: "Variables and types, functions, DOM selection and events, form validation.",
      },
      {
        unitNo: 4,
        title: "Forms, Validation and Accessibility (practical)",
        topics: "Input types and constraints, client-side validation, labels and ARIA basics, keyboard navigation.",
      },
      {
        unitNo: 5,
        title: "Mini Website Project (practical)",
        topics: "Multi-page site structure, navigation, asset organisation, responsive layout, deployment checklist.",
      },
    ],
  },
  {
    code: "BCC351",
    name: "Internship Assessment / Mini Project",
    type: "practical",
    credits: 2,
    category: "project",
    slot: "Project",
    sheetKind: "key-concept-sheet",
    unitBasis: "practical-outline",
    source: CSE_PDF,
    units: [
      {
        unitNo: 1,
        title: "Mini Project Report and Viva",
        topics:
          "Problem statement, scope, literature and tool survey, design, implementation, testing, results, limitations and future work; report structure and viva preparation.",
      },
    ],
  },
];

/** Subjects that exist in the scheme but whose unit lists were not verified here. */
export const UNVERIFIED_CHOICES = [
  { code: "BAS303", name: "Mathematics-IV", slot: "Science Based Open Elective / Mathematics-IV" },
  { code: "BVE301", name: "Universal Human Value and Professional Ethics", slot: "Universal Human Values / Technical Communication" },
  { code: "BAS301", name: "Technical Communication", slot: "Universal Human Values / Technical Communication" },
];

export function findByCode(code: string): SyllabusSubject | undefined {
  return AKTU_CSE_SEM3_SUBJECTS.find((subject) => subject.code.toUpperCase() === code.toUpperCase());
}
