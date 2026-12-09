# Unit 1 — Sets, Relations, Functions and Mathematical Induction

These notes follow the AKTU BCS303 (Discrete Structures and Theory of Logic) Unit 1 scope: set theory, binary relations, functions and the principle of mathematical induction. Every definition is stated in the form expected in the end-semester paper, and each concept is followed by a worked example.

## 1. Sets

A **set** is a well-defined collection of distinct objects, called its elements. Sets are written in roster form, A = {1, 2, 3}, or in set-builder form, A = {x : x is an even natural number less than 10}.

- The **empty set** ∅ contains no element. The **universal set** U contains every object under discussion.
- A is a **subset** of B, written A ⊆ B, when every element of A is an element of B. If also A ≠ B, A is a **proper subset** of B.
- The **power set** P(A) is the set of all subsets of A. If |A| = n then |P(A)| = 2^n.
- The **cardinality** |A| is the number of elements of A.

### Set operations

For sets A and B:

- Union: A ∪ B = {x : x ∈ A or x ∈ B}
- Intersection: A ∩ B = {x : x ∈ A and x ∈ B}
- Difference: A − B = {x : x ∈ A and x ∉ B}
- Complement: A′ = U − A
- Symmetric difference: A ⊕ B = (A − B) ∪ (B − A)

### Laws of set algebra

1. Idempotent: A ∪ A = A, A ∩ A = A
2. Commutative: A ∪ B = B ∪ A, A ∩ B = B ∩ A
3. Associative: (A ∪ B) ∪ C = A ∪ (B ∪ C)
4. Distributive: A ∩ (B ∪ C) = (A ∩ B) ∪ (A ∩ C), and dually for ∪ over ∩
5. Identity: A ∪ ∅ = A, A ∩ U = A
6. Complement: A ∪ A′ = U, A ∩ A′ = ∅
7. De Morgan: (A ∪ B)′ = A′ ∩ B′, (A ∩ B)′ = A′ ∪ B′
8. Absorption: A ∪ (A ∩ B) = A, A ∩ (A ∪ B) = A

### Cartesian product

A × B = {(a, b) : a ∈ A, b ∈ B}. If |A| = m and |B| = n then |A × B| = mn. A × B and B × A are different unless A = B.

**Worked example 1.** Let A = {1, 2, 3}. Write P(A) and verify its size.

P(A) = {∅, {1}, {2}, {3}, {1,2}, {1,3}, {2,3}, {1,2,3}}. There are 8 = 2^3 subsets, as expected.

**Worked example 2.** Let U = {1, 2, …, 10}, A = {1, 2, 3, 4}, B = {3, 4, 5, 6}. Verify De Morgan's law for union.

A ∪ B = {1, 2, 3, 4, 5, 6}, so (A ∪ B)′ = {7, 8, 9, 10}.
A′ = {5, 6, 7, 8, 9, 10} and B′ = {1, 2, 7, 8, 9, 10}, so A′ ∩ B′ = {7, 8, 9, 10}.
Both sides are equal, so the law holds for this pair.

## 2. Relations

A **binary relation** R from A to B is a subset of A × B. We write a R b when (a, b) ∈ R. The **domain** is the set of first coordinates that occur, the **range** is the set of second coordinates, and the **inverse** relation R⁻¹ = {(b, a) : (a, b) ∈ R}.

A relation on a set A is a subset of A × A. The number of relations on a set of n elements is 2^(n²), because A × A has n² ordered pairs and each may or may not be included.

### Properties of a relation R on A

- **Reflexive:** a R a for every a ∈ A.
- **Symmetric:** a R b implies b R a.
- **Antisymmetric:** a R b and b R a together imply a = b.
- **Transitive:** a R b and b R c together imply a R c.

### Equivalence relation

R is an **equivalence relation** when it is reflexive, symmetric and transitive. It splits A into disjoint **equivalence classes**; the classes form a partition of A, and every element lies in exactly one class.

**Worked example 3.** On A = {1, 2, 3, 4, 5, 6}, define a R b when a − b is divisible by 3. Show that R is an equivalence relation and list its classes.

Reflexive: a − a = 0, divisible by 3. Symmetric: if a − b = 3k then b − a = −3k. Transitive: if a − b = 3k and b − c = 3m then a − c = 3(k + m). So R is an equivalence relation.
Classes: [1] = {1, 4}, [2] = {2, 5}, [3] = {3, 6}. These three classes are disjoint and their union is A.

### Partial order relation

R is a **partial order** when it is reflexive, antisymmetric and transitive; (A, R) is then a **partially ordered set** (poset). If every pair is comparable the order is a **total order**. A **Hasse diagram** draws a poset with larger elements above smaller ones, omitting self-loops and edges implied by transitivity.

**Worked example 4.** On A = {1, 2, 3, 6}, let a R b mean a divides b. R is reflexive (a | a), antisymmetric (a | b and b | a give a = b) and transitive (a | b, b | c give a | c). It is a partial order, and it is not a total order because 2 and 3 are incomparable.

### Composition of relations

If R ⊆ A × B and S ⊆ B × C, then S ∘ R = {(a, c) : there exists b ∈ B with (a, b) ∈ R and (b, c) ∈ S}. Composition is associative but not commutative.

## 3. Functions

A **function** f : A → B assigns to every element of A exactly one element of B. A is the domain, B the codomain, and the set of values actually taken is the range (image).

- **Injective (one-to-one):** f(a₁) = f(a₂) implies a₁ = a₂.
- **Surjective (onto):** every b ∈ B equals f(a) for some a ∈ A, that is, range = codomain.
- **Bijective:** both injective and surjective. Only a bijection has an inverse function f⁻¹ : B → A.

For finite sets with |A| = m and |B| = n, the number of functions from A to B is n^m; the number of injective functions is n(n − 1) … (n − m + 1) when n ≥ m. By the **pigeonhole principle**, no injective function exists from A to B when m > n.

**Worked example 5.** Show that f : R → R, f(x) = 2x + 3 is a bijection and find f⁻¹.

Injective: 2x₁ + 3 = 2x₂ + 3 gives x₁ = x₂. Surjective: for any y ∈ R choose x = (y − 3)/2, then f(x) = y. Hence f is bijective and f⁻¹(y) = (y − 3)/2.

**Worked example 6.** Let f : N → N, f(x) = x². This is injective because x₁² = x₂² with x₁, x₂ ≥ 0 gives x₁ = x₂. It is not surjective, because no natural number squares to 2.

**Composition.** If f : A → B and g : B → C then (g ∘ f)(x) = g(f(x)). Composition of injective functions is injective, of surjective functions is surjective, and of bijections is a bijection. In general f ∘ g ≠ g ∘ f.

## 4. Principle of mathematical induction

To prove a statement P(n) for all integers n ≥ n₀:

1. **Basis:** prove P(n₀).
2. **Induction hypothesis:** assume P(k) is true for some arbitrary k ≥ n₀.
3. **Inductive step:** using that assumption, prove P(k + 1).
4. Conclude P(n) is true for every n ≥ n₀.

**Strong induction** assumes P(n₀), P(n₀ + 1), …, P(k) and then proves P(k + 1); it is used for recurrence relations and integer factorisation arguments.

**Worked example 7.** Prove that 1 + 2 + … + n = n(n + 1)/2 for n ≥ 1.

Basis n = 1: left side 1, right side 1 · 2 / 2 = 1.
Assume 1 + 2 + … + k = k(k + 1)/2. Then
1 + 2 + … + k + (k + 1) = k(k + 1)/2 + (k + 1) = (k + 1)(k + 2)/2,
which is the formula for n = k + 1. Hence true for all n ≥ 1.

**Worked example 8.** Prove that 2^n > n for every n ≥ 1.

Basis n = 1: 2 > 1. Assume 2^k > k. Then 2^(k+1) = 2 · 2^k > 2k ≥ k + 1 for k ≥ 1. Hence 2^(k+1) > k + 1.

**Worked example 9.** Prove that n³ − n is divisible by 6 for every n ≥ 1.

Basis n = 1: 0 is divisible by 6. Assume k³ − k = 6m. Then
(k + 1)³ − (k + 1) = k³ + 3k² + 3k + 1 − k − 1 = (k³ − k) + 3k(k + 1) = 6m + 3k(k + 1).
Since k(k + 1) is even, 3k(k + 1) is divisible by 6, so the whole expression is divisible by 6.

**Common mistakes.** Verifying only the basis, using the statement to be proved inside the inductive step, and forgetting to state the range of n. In an exam, write the basis, the hypothesis and the step as three separate labelled lines.

## Exam checklist

- Be able to state and apply the eight set laws and both De Morgan laws.
- Distinguish equivalence and partial order by their three properties; give the partition for an equivalence relation.
- Prove injective, surjective or bijective from the definition, then compute the inverse.
- Write induction proofs with an explicit basis and hypothesis; for divisibility, factor out the inductive expression before substituting.
- Show a Hasse diagram for small posets and identify maximal, minimal, greatest and least elements.

## Practice questions

1. If |A| = 4 and |B| = 3, find |P(A × B)| and the number of relations from A to B.
2. On Z, define a R b when a − b is even. Prove R is an equivalence relation and describe its classes.
3. Draw the Hasse diagram for the divisors of 12 ordered by divisibility and list the maximal and minimal elements.
4. Prove by induction that 1² + 2² + … + n² = n(n + 1)(2n + 1)/6.
5. Show that f : R → R, f(x) = 3x − 5 is a bijection and find its inverse.
6. Prove that 3^n − 1 is divisible by 2 for every n ≥ 1.

These practice questions are written for revision. They are not previous year papers; actual papers are kept in the Previous Year Papers section of this subject.
