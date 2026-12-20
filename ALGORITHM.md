# Matching and withdrawal repair

Let each active participant appear once on the giver side of a bipartite graph and once on the receiver side. An edge from giver `A` to receiver `B` is eligible when they are different people and the organizer has allowed that direction. Excluding `A → B` leaves `B → A` eligible.

## Initial draw

The draw randomizes the order of givers and each giver’s eligible receiver list with Node’s secure random generator. It uses depth-first augmenting paths to assign one receiver per giver. When a desired receiver already has a giver, it tries to move that giver to another eligible receiver. This step matters because a greedy choice can consume the only receiver another giver can take.

After all searches succeed, the draw validates that every active participant appears exactly once on both sides and that every edge is allowed. Failure produces no assignment. Reciprocal pairs and separate cycles are valid. The random traversal order does not provide a uniform sample of valid matchings.

For `n` participants and `E` eligible edges, edge construction takes `O(n²)` time and DFS takes up to `O(nE)` time. The graph uses `O(n + E)` space, plus storage for the exclusions.

## Withdrawal

Removing one participant breaks the edge to their receiver and the edge from their giver. The remaining valid edges are a matching with one free giver and one free receiver. The repair runs a breadth-first search from the free giver. It follows eligible unmatched edges to receivers, then follows preserved matched edges back to givers, until it reaches the free receiver. It flips those edges and validates the resulting assignment against the remaining roster.

For example, with `A → B → C → D → A`, removing `B` can leave `A → C`, `C → D`, and `D → A`. Only `A` changes their recipient. If `A → C` is forbidden, the search considers eligible chains that change other givers.

The shortest path changes the fewest remaining givers. Any other valid result differs from the preserved edges by an augmenting path and possibly alternating cycles. Flipping a cycle would displace additional preserved matches and cannot shorten the necessary path. The implementation scans up to `n` receivers per reached giver, for `O(n²)` time and `O(n)` traversal state, plus storage for exclusions and the output.

The guarantee applies to one removal at a time. Competing operations retry from the latest group revision. If there is no valid path, the group keeps its previous roster and matching, and the user and organizer get private notices.
