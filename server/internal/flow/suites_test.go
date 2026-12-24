package flow

import (
	"fmt"

	"github.com/CyberCute-Studio/storycreep/server/internal/expr"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/published"
	"github.com/CyberCute-Studio/storycreep/server/internal/semantics"
	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// The suites of the conformance suite. Each scenario's events, views, and
// states are written from PRD §5.8.5 and schema/conformance/README.md, not
// from what this package's runtime gives, which TestConformance holds to
// them.

// The phases of a state's cursor.
const (
	awaitingChoice = published.PhaseAwaitingChoice
	endedPhase     = published.PhaseEnded
)

// choicesSuite is of an element's choices: conditions, on-exit, on-traverse,
// and on-enter in their order, an ending, a dead end, no choices, advance,
// start, goto, values set while the flow awaits a choice, a component's
// runtime attributes, and strict mode.
func choicesSuite() *suite {
	s := &suite{
		name: "choices", code: "C1", project: "Choices",
		variables: []fixtureVar{
			{id: "CASH", key: "gold", typ: value.Int, def: 0},
			{id: "MET", key: "met", typ: value.Bool, def: false},
			{id: "NAME", key: "name", typ: value.String, def: "Ann"},
		},
		types: []fixtureType{{id: "CHAR", key: "character", name: "Character", attributes: []fixtureAttribute{
			{id: "TRST", key: "trust", name: "Trust", typ: value.Int, def: 0, runtime: true},
			{id: "MD", key: "mood", name: "Mood", typ: value.Enum, def: "calm", runtime: true,
				options: []string{"calm", "wary", "angry"}},
			{id: "TAG", key: "title", name: "Title", typ: value.String, def: ""},
		}}},
		components: []fixtureComponent{{id: "KEEPER", key: "elara", name: "Elara", typ: "CHAR",
			values: map[string]any{"TRST": 1, "MD": "wary", "TAG": "Keeper"}}},
		boards: []fixtureBoard{{id: "PAGE", slug: "main", name: "Main", entry: "START",
			nodes: []fixtureNode{
				{id: "START", typ: element, text: "Hello, {name}. You have {gold} gold.", onEnter: "gold += 1",
					onExit: `signal("left_start", gold)`},
				{id: "MARKET", typ: element, text: "You buy a rope.", onExit: `signal("market_exit")`},
				{id: "CHAT", typ: element, text: "[elara] is {elara.mood}. Trust: {elara.trust}.",
					onEnter: "elara.trust += 1\nelara.mood = \"calm\"\nsignal(\"chat_enter\", elara.trust)"},
				{id: "BYE", typ: element, ending: true, text: "Goodbye, {name}.", onExit: `signal("bye_exit")`},
				{id: "GATED", typ: element, text: "A locked door.", onExit: `signal("gated_exit")`},
			},
			connections: []fixtureConnection{
				{id: "PAY", from: "START", to: "MARKET", label: "Buy a rope", condition: "gold >= 2",
					onTraverse: "gold -= 2"},
				{id: "ASK", from: "START", to: "CHAT", label: "Talk to [elara]",
					onTraverse: "met = true\nsignal(\"asking\", met)"},
				{id: "DEPART", from: "START", to: "BYE", label: "Leave", condition: "met"},
				{id: "BACK", from: "CHAT", to: "START"},
				{id: "REPEAT", from: "BYE", to: "START", label: "Again"},
				{id: "FREE", from: "GATED", to: "START", label: "Open", condition: "gold > 100"},
			}}},
		entry: [2]string{"PAGE", "START"},
	}
	greeting := func(name string, gold int) string { return fmt.Sprintf("Hello, %s. You have %d gold.", name, gold) }
	// atStart is the view at START, where met is false: buying a rope is a
	// choice from 2 gold.
	atStart := func(gold int) viewJSON {
		if gold >= 2 {
			return awaiting("START", greeting("Ann", gold), false, "PAY", "Buy a rope", "ASK", "Talk to Elara")
		}
		return awaiting("START", greeting("Ann", gold), false, "ASK", "Talk to Elara")
	}
	atStartMet := awaiting("START", greeting("Ann", 2), false, "PAY", "Buy a rope", "ASK", "Talk to Elara",
		"DEPART", "Leave")
	started := step(start("", ""), events(enter("START"), ready("START")), atStart(1))
	asked := step(choose("ASK"), events(signal("left_start", expr.IntValue(1)), exit("START"),
		signal("asking", expr.BoolValue(true)), enter("CHAT"), signal("chat_enter", expr.IntValue(2)),
		ready("CHAT")), awaiting("CHAT", "Elara is calm. Trust: 2.", true, "BACK", ""))
	back := step(in(callAdvance), events(exit("CHAT"), enter("START"), ready("START")), atStartMet)
	s.scenarios = []scenarioJSON{
		{
			Note: "PRD §5.8.5: start() with neither a board nor a node starts at the project's entry: the node's " +
				"visit count, then its on-enter, then its choices, of which one whose condition is false is hidden",
			Steps: []stepJSON{withState(started, s.state("PAGE", "START", awaitingChoice,
				map[string]any{"CASH": 1}, nil, map[string]int{"START": 1}))},
		},
		{
			Note: "PRD §5.8.5: a choice runs the current node's on-exit, then the connection's on-traverse, then " +
				"the target's visit count and on-enter, then its choices",
			Steps: []stepJSON{started, withState(asked, s.state("PAGE", "CHAT", awaitingChoice,
				map[string]any{"CASH": 1, "MET": true}, map[[2]string]any{{"KEEPER", "TRST"}: 2, {"KEEPER", "MD"}: "calm"},
				map[string]int{"START": 1, "CHAT": 1}))},
		},
		{
			Note: "advance() takes the one connection that leaves the node, which has no condition, and the next " +
				"node's choices are built from the state as it is when the flow arrives there",
			Steps: []stepJSON{started, asked, back},
		},
		{
			Note: "PRD §5.8.5: at a node that no connection leaves, the flow ends, a dead end: the node's ready, " +
				"then its on-exit, then the end, and the node stays the current one",
			Steps: []stepJSON{started, asked, back, withState(step(choose("PAY"), events(
				signal("left_start", expr.IntValue(2)), exit("START"), enter("MARKET"), ready("MARKET"),
				signal("market_exit"), exit("MARKET"), end(ReasonDeadEnd)), ended("MARKET", "You buy a rope.")),
				s.state("PAGE", "MARKET", endedPhase, map[string]any{"CASH": 0, "MET": true},
					map[[2]string]any{{"KEEPER", "TRST"}: 2, {"KEEPER", "MD"}: "calm"},
					map[string]int{"START": 2, "CHAT": 1, "MARKET": 1}))},
		},
		{
			Note: "PRD §5.8.5: at an ending, the flow ends after the node's on-exit, though a connection leaves it",
			Steps: []stepJSON{started, asked, back, step(choose("DEPART"), events(
				signal("left_start", expr.IntValue(2)), exit("START"), enter("BYE"), ready("BYE"),
				signal("bye_exit"), exit("BYE"), end(ReasonEnding)), ended("BYE", "Goodbye, Ann."))},
		},
		{
			Note: "PRD §5.8.5: at a node whose connections' conditions are all false, the flow ends with " +
				"no_choices, after its on-exit; goto() runs the current node's on-exit, but no connection's " +
				"on-traverse",
			Steps: []stepJSON{started, step(gotoNode(bd("PAGE"), nd("GATED")), events(
				signal("left_start", expr.IntValue(1)), exit("START"), enter("GATED"), ready("GATED"),
				signal("gated_exit"), exit("GATED"), end(ReasonNoChoices)), ended("GATED", "A locked door."))},
		},
		{
			Note: "a choice that is not one of the current node's is invalid_choice, and advance() at a node " +
				"that several connections leave is cannot_advance, and neither changes anything",
			Steps: []stepJSON{started,
				step(choose("PAY"), events(fault(InvalidChoice, "", "")), atStart(1)),
				step(in(callAdvance), events(fault(CannotAdvance, "", "")), atStart(1)),
			},
		},
		{
			Note: "once the flow ended, a choice is invalid_choice and an advance cannot_advance, and goto() " +
				"does not run the on-exit of the node that it ended at again",
			Steps: []stepJSON{started,
				step(gotoNode(bd("PAGE"), nd("BYE")), events(signal("left_start", expr.IntValue(1)), exit("START"),
					enter("BYE"), ready("BYE"), signal("bye_exit"), exit("BYE"), end(ReasonEnding)),
					ended("BYE", "Goodbye, Ann.")),
				step(choose("REPEAT"), events(fault(InvalidChoice, "", "")), ended("BYE", "Goodbye, Ann.")),
				step(in(callAdvance), events(fault(CannotAdvance, "", "")), ended("BYE", "Goodbye, Ann.")),
				step(gotoNode(bd("PAGE"), nd("START")), events(enter("START"), ready("START")), atStart(2)),
			},
		},
		{
			Note: "FR-PLAY-02 AC1: a value set while the flow awaits a choice shows in the text at once, and the " +
				"choices stay those that were built when the flow arrived at the node",
			Steps: []stepJSON{started,
				step(setVariable("CASH", 5), events(), awaiting("START", greeting("Ann", 5), false, "ASK",
					"Talk to Elara")),
				step(setVariable("NAME", "Bo"), events(), awaiting("START", greeting("Bo", 5), false, "ASK",
					"Talk to Elara")),
				step(choose("ASK"), events(signal("left_start", expr.IntValue(5)), exit("START"),
					signal("asking", expr.BoolValue(true)), enter("CHAT"), signal("chat_enter", expr.IntValue(2)),
					ready("CHAT")), awaiting("CHAT", "Elara is calm. Trust: 2.", true, "BACK", "")),
				step(setAttribute("KEEPER", "TRST", 7), events(), awaiting("CHAT", "Elara is calm. Trust: 7.", true,
					"BACK", "")),
				step(setAttribute("KEEPER", "MD", "angry"), events(), awaiting("CHAT", "Elara is angry. Trust: 7.",
					true, "BACK", "")),
			},
		},
		{
			Note: "PRD §5.8.5: start() at a node, or at a board's entry node, does not run the current node's " +
				"on-exit, wherever the flow is",
			Steps: []stepJSON{
				step(start("", nd("CHAT")), events(enter("CHAT"), signal("chat_enter", expr.IntValue(2)),
					ready("CHAT")), awaiting("CHAT", "Elara is calm. Trust: 2.", true, "BACK", "")),
				step(start(bd("PAGE"), ""), events(enter("START"), ready("START")), atStart(1)),
			},
		},
		{
			Note: "a start or a goto of a board or a node that the snapshot does not have, or of a node of " +
				"another board than the one that it names, is unknown_node, and moves the flow nowhere",
			Steps: []stepJSON{
				step(start("", nd("NADA")), events(fault(UnknownNode, "", "")), notStarted),
				started,
				step(gotoNode(bd("NADA"), ""), events(fault(UnknownNode, "", "")), atStart(1)),
				step(gotoNode("", nd("NADA")), events(fault(UnknownNode, "", "")), atStart(1)),
				step(gotoNode(bd("NADA"), nd("START")), events(fault(UnknownNode, "", "")), atStart(1)),
			},
		},
		{
			Note: "FR-GODOT-08 AC2: in strict mode, a call that reports a runtime error runs as it runs in " +
				"non-strict mode, and then halts the flow: a choice, an advance, and a goto report flow_halted " +
				"and change nothing, until start() clears the halt",
			Strict: true,
			Steps: []stepJSON{started,
				step(choose("PAY"), events(fault(InvalidChoice, "", "")), halted(atStart(1))),
				step(choose("ASK"), events(fault(FlowHalted, "", "")), halted(atStart(1))),
				step(in(callAdvance), events(fault(FlowHalted, "", "")), halted(atStart(1))),
				step(gotoNode(bd("PAGE"), nd("BYE")), events(fault(FlowHalted, "", "")), halted(atStart(1))),
				step(start("", ""), events(enter("START"), ready("START")), atStart(2)),
			},
		},
	}
	return s
}

// branchesSuite is of branches: each kind of output, a picked output's
// connections, the ends that a branch has, cycles and chains of branches,
// and start and goto of one.
func branchesSuite() *suite {
	s := &suite{
		name: "branches", code: "C2", project: "Branches",
		variables: []fixtureVar{{id: "PTS", key: "score", typ: value.Int, def: 0}},
		boards: []fixtureBoard{{id: "RANK", slug: "roll", name: "Roll", entry: "START",
			nodes: []fixtureNode{
				{id: "START", typ: element, text: "Roll the dice."},
				{id: "GATE", typ: branch, onEnter: `signal("gate_enter", score)`, onExit: `signal("gate_exit")`,
					outputs: []fixtureOutput{{id: "GH", kind: published.OutputIf, condition: "score >= 10"},
						{id: "GM", kind: published.OutputElseIf, condition: "score >= 5"},
						{id: "GE", kind: published.OutputElse}}},
				{id: "BEST", typ: element, ending: true, text: "You win with {score}."},
				{id: "EVEN", typ: element, ending: true, text: "A draw."},
				{id: "BAD", typ: element, ending: true, text: "You lose."},
				{id: "NEB", typ: branch, onExit: `signal("neb_exit")`,
					outputs: []fixtureOutput{{id: "NEA", kind: published.OutputIf, condition: "score > 0"}}},
				{id: "NCB", typ: branch, onExit: `signal("ncb_exit")`,
					outputs: []fixtureOutput{{id: "NCA", kind: published.OutputIf, condition: "true"}}},
				{id: "AFB", typ: branch, onExit: `signal("afb_exit")`,
					outputs: []fixtureOutput{{id: "AFF", kind: published.OutputIf, condition: "score > 100"},
						{id: "AFE", kind: published.OutputElse}}},
				{id: "CYC", typ: branch, onEnter: "score += 1",
					outputs: []fixtureOutput{{id: "CYA", kind: published.OutputIf, condition: "score < 3"},
						{id: "CYE", kind: published.OutputElse}}},
				{id: "END", typ: element, ending: true, text: "Looped {score} times."},
				{id: "SPN", typ: branch, onExit: `signal("spn_exit")`,
					outputs: []fixtureOutput{{id: "SPT", kind: published.OutputIf, condition: "true"}}},
				{id: "CHA", typ: branch, outputs: []fixtureOutput{{id: "CAT", kind: published.OutputIf, condition: "true"}}},
				{id: "CHB", typ: branch, outputs: []fixtureOutput{{id: "CBT", kind: published.OutputIf, condition: "true"}}},
			},
			connections: []fixtureConnection{
				{id: "HGH", from: "START", to: "GATE", label: "High", onTraverse: "score = 10"},
				{id: "MDD", from: "START", to: "GATE", label: "Mid", onTraverse: "score = 5"},
				{id: "SMA", from: "START", to: "GATE", label: "Low", onTraverse: "score = 1"},
				{id: "NEC", from: "START", to: "NEB", label: "No else"},
				{id: "NCC", from: "START", to: "NCB", label: "Unconnected"},
				{id: "AFC", from: "START", to: "AFB", label: "All false"},
				{id: "RPT", from: "START", to: "CYC", label: "Loop"},
				{id: "FVR", from: "START", to: "SPN", label: "Forever"},
				{id: "CHN", from: "START", to: "CHA", label: "Chain"},
				{id: "SKP", from: "GATE", port: "GH", to: "BAD", condition: "score > 100",
					onTraverse: `signal("skipped")`},
				{id: "TKN", from: "GATE", port: "GH", to: "BEST", onTraverse: `signal("taken")`},
				{id: "NVR", from: "GATE", port: "GH", to: "BAD", condition: "score / 0 > 0"},
				{id: "GMC", from: "GATE", port: "GM", to: "EVEN"},
				{id: "GEC", from: "GATE", port: "GE", to: "BAD"},
				{id: "NEX", from: "NEB", port: "NEA", to: "BEST"},
				{id: "AF1", from: "AFB", port: "AFE", to: "BEST", condition: "score > 0"},
				{id: "AF2", from: "AFB", port: "AFE", to: "BAD", condition: "score < 0"},
				{id: "CYB", from: "CYC", port: "CYA", to: "CYC"},
				{id: "CYD", from: "CYC", port: "CYE", to: "END"},
				{id: "SPB", from: "SPN", port: "SPT", to: "SPN"},
				{id: "CAB", from: "CHA", port: "CAT", to: "CHB"},
				{id: "CBB", from: "CHB", port: "CBT", to: "BEST"},
			}}},
		entry: [2]string{"RANK", "START"},
	}
	started := step(start("", ""), events(enter("START"), ready("START")), awaiting("START", "Roll the dice.",
		false, "HGH", "High", "MDD", "Mid", "SMA", "Low", "NEC", "No else", "NCC", "Unconnected", "AFC",
		"All false", "RPT", "Loop", "FVR", "Forever", "CHN", "Chain"))
	// spin are the events of a choice of the cycle of the branch SPN: its
	// passes, each its on-exit, and then its end, after its on-exit too.
	spin := events(enter("SPN"))
	for range MaxPasses {
		spin = append(spin, signal("spn_exit"), exit("SPN"), enter("SPN"))
	}
	spin = append(events(exit("START")), append(spin, fault(FlowLoop, nd("SPN"), ""), ready("SPN"),
		signal("spn_exit"), exit("SPN"), end(ReasonDeadEnd))...)
	s.scenarios = []scenarioJSON{
		{
			Note: "FR-EDIT-04: a branch picks its first output whose condition holds, and goes on by itself by " +
				"the first connection of the output whose condition holds, without evaluating the conditions of " +
				"the connections after it, of which one would report division_by_zero: the branch's on-exit, " +
				"then that connection's on-traverse, without awaiting a choice",
			Steps: []stepJSON{started, withState(step(choose("HGH"), events(exit("START"), enter("GATE"),
				signal("gate_enter", expr.IntValue(10)), signal("gate_exit"), exit("GATE"), signal("taken"),
				enter("BEST"), ready("BEST"), exit("BEST"), end(ReasonEnding)), ended("BEST", "You win with 10.")),
				s.state("RANK", "BEST", endedPhase, map[string]any{"PTS": 10}, nil,
					map[string]int{"START": 1, "GATE": 1, "BEST": 1}))},
		},
		{
			Note: "FR-EDIT-04: a branch picks its elseif when its if's condition does not hold",
			Steps: []stepJSON{started, step(choose("MDD"), events(exit("START"), enter("GATE"),
				signal("gate_enter", expr.IntValue(5)), signal("gate_exit"), exit("GATE"), enter("EVEN"),
				ready("EVEN"), exit("EVEN"), end(ReasonEnding)), ended("EVEN", "A draw."))},
		},
		{
			Note: "FR-EDIT-04: a branch picks its else when no other output's condition holds",
			Steps: []stepJSON{started, step(choose("SMA"), events(exit("START"), enter("GATE"),
				signal("gate_enter", expr.IntValue(1)), signal("gate_exit"), exit("GATE"), enter("BAD"),
				ready("BAD"), exit("BAD"), end(ReasonEnding)), ended("BAD", "You lose."))},
		},
		{
			Note: "FR-EDIT-04 AC1: at a branch whose conditions are all false and which has no else, the flow " +
				"ends, a dead end: the branch's ready, then its on-exit, then the end",
			Steps: []stepJSON{started, step(choose("NEC"), events(exit("START"), enter("NEB"), ready("NEB"),
				signal("neb_exit"), exit("NEB"), end(ReasonDeadEnd)), ended("NEB", ""))},
		},
		{
			Note: "at a branch whose picked output no connection leaves, the flow ends, a dead end",
			Steps: []stepJSON{started, step(choose("NCC"), events(exit("START"), enter("NCB"), ready("NCB"),
				signal("ncb_exit"), exit("NCB"), end(ReasonDeadEnd)), ended("NCB", ""))},
		},
		{
			Note: "at a branch whose picked output's connections' conditions are all false, the flow ends with " +
				"no_choices",
			Steps: []stepJSON{started, step(choose("AFC"), events(exit("START"), enter("AFB"), ready("AFB"),
				signal("afb_exit"), exit("AFB"), end(ReasonNoChoices)), ended("AFB", ""))},
		},
		{
			Note: "a cycle of branches goes round until a condition that its scripts change fails, each pass a " +
				"visit of the branch",
			Steps: []stepJSON{started, withState(step(choose("RPT"), events(exit("START"), enter("CYC"),
				exit("CYC"), enter("CYC"), exit("CYC"), enter("CYC"), exit("CYC"), enter("END"), ready("END"),
				exit("END"), end(ReasonEnding)), ended("END", "Looped 3 times.")),
				s.state("RANK", "END", endedPhase, map[string]any{"PTS": 3}, nil,
					map[string]int{"START": 1, "CYC": 3, "END": 1}))},
		},
		{
			Note: "a cycle of branches whose conditions always hold ends once the flow has passed through 100 " +
				"branches in one call: flow_loop, then a dead end at the branch, after its on-exit",
			Steps: []stepJSON{started, withState(step(choose("FVR"), spin, ended("SPN", "")),
				s.state("RANK", "SPN", endedPhase, nil, nil, map[string]int{"START": 1, "SPN": MaxPasses + 1}))},
		},
		{
			Note: "a chain of branches passes through each, and the flow comes to rest at the element after them",
			Steps: []stepJSON{started, step(choose("CHN"), events(exit("START"), enter("CHA"), exit("CHA"),
				enter("CHB"), exit("CHB"), enter("BEST"), ready("BEST"), exit("BEST"), end(ReasonEnding)),
				ended("BEST", "You win with 0."))},
		},
		{
			Note: "start() at a branch, and goto() of one, pass through it as a connection to it does",
			Steps: []stepJSON{
				step(start("", nd("GATE")), events(enter("GATE"), signal("gate_enter", expr.IntValue(0)),
					signal("gate_exit"), exit("GATE"), enter("BAD"), ready("BAD"), exit("BAD"), end(ReasonEnding)),
					ended("BAD", "You lose.")),
				withState(step(gotoNode("", nd("GATE")), events(enter("GATE"), signal("gate_enter", expr.IntValue(0)),
					signal("gate_exit"), exit("GATE"), enter("BAD"), ready("BAD"), exit("BAD"), end(ReasonEnding)),
					ended("BAD", "You lose.")),
					s.state("RANK", "BAD", endedPhase, nil, nil, map[string]int{"GATE": 2, "BAD": 2})),
			},
		},
	}
	return s
}

// jumpersSuite is of jumpers to the same board and to another, board entry
// and resetOnEnter, board-scoped variables of one key on two boards, start,
// goto, and reset, a jumper without a target, of an element's connection and
// of a branch's, and load_state. Its snapshot is a draft, which alone may
// have a jumper without a target.
func jumpersSuite() *suite {
	s := &suite{
		name: "jumpers", code: "C3", project: "Jumpers", draft: true,
		variables: []fixtureVar{
			{id: "TRPS", key: "trips", typ: value.Int, def: 0},
			{id: "CNT", key: "laps", typ: value.Int, def: 0},
			{id: "HTMP", key: "temp", typ: value.Int, def: 0, board: "HRB", reset: true},
			{id: "HKEEP", key: "keep", typ: value.Int, def: 0, board: "HRB"},
			{id: "BTMP", key: "temp", typ: value.Int, def: 0, board: "BEACN", reset: true},
			{id: "BKEEP", key: "keep", typ: value.Int, def: 0, board: "BEACN"},
		},
		boards: []fixtureBoard{
			{id: "HRB", slug: "harbour", name: "Harbour", entry: "HENTRY",
				nodes: []fixtureNode{
					{id: "HENTRY", typ: element, text: "Harbour: temp {temp}, keep {keep}.",
						onEnter: "temp += 1\nkeep += 1", onExit: `signal("harbour_exit")`},
					{id: "HSD", typ: element, text: "Side: temp {temp}.", onEnter: "temp += 10"},
					{id: "JSD", typ: jumper, target: [2]string{"HRB", "HSD"}},
					{id: "JBC", typ: jumper, target: [2]string{"BEACN", "BENTRY"}},
					{id: "JBRK", typ: jumper},
					{id: "FRK", typ: branch, onEnter: `signal("fork_enter")`, onExit: `signal("fork_exit")`,
						outputs: []fixtureOutput{{id: "FRKT", kind: published.OutputIf, condition: "true"}}},
					{id: "RND", typ: branch, onEnter: "laps += 1",
						outputs: []fixtureOutput{{id: "RNDA", kind: published.OutputIf, condition: "laps <= 100"},
							{id: "RNDE", kind: published.OutputElse}}},
				},
				connections: []fixtureConnection{
					{id: "TSD", from: "HENTRY", to: "JSD", label: "Side"},
					{id: "TBC", from: "HENTRY", to: "JBC", label: "Beacon", onTraverse: "trips += 1"},
					{id: "TBRK", from: "HENTRY", to: "JBRK", label: "Broken", onTraverse: `signal("broken_traverse")`},
					{id: "TFRK", from: "HENTRY", to: "FRK", label: "Fork"},
					{id: "SDB", from: "HSD", to: "HENTRY"},
					{id: "FKJ", from: "FRK", port: "FRKT", to: "JBRK", onTraverse: `signal("fork_traverse")`},
					{id: "RNDB", from: "RND", port: "RNDA", to: "RND"},
					{id: "RNDJ", from: "RND", port: "RNDE", to: "JBRK"},
				}},
			{id: "BEACN", slug: "lighthouse", name: "Lighthouse", entry: "BENTRY",
				nodes: []fixtureNode{
					{id: "BENTRY", typ: element, text: "Lighthouse: temp {temp}, keep {keep}, trips {trips}.",
						onEnter: "temp += 1\nkeep += 1"},
					{id: "JHM", typ: jumper, target: [2]string{"HRB", "HENTRY"}},
				},
				connections: []fixtureConnection{{id: "THM", from: "BENTRY", to: "JHM", label: "Home"}}},
		},
		entry: [2]string{"HRB", "HENTRY"},
	}
	harbour := func(temp, keep int) viewJSON {
		return awaiting("HENTRY", fmt.Sprintf("Harbour: temp %d, keep %d.", temp, keep), false, "TSD", "Side", "TBC",
			"Beacon", "TBRK", "Broken", "TFRK", "Fork")
	}
	// laps are the events of a start at the branch RND, which passes through
	// itself 100 times, and at its 101st entry takes its else, whose
	// connection leads to the jumper without a target.
	laps := events(enter("RND"))
	for range MaxPasses {
		laps = append(laps, exit("RND"), enter("RND"))
	}
	laps = append(laps, fault(JumperBroken, nd("JBRK"), ""), ready("RND"), exit("RND"), end(ReasonDeadEnd))
	beacon := func(temp, keep, trips int) viewJSON {
		return awaiting("BENTRY", fmt.Sprintf("Lighthouse: temp %d, keep %d, trips %d.", temp, keep, trips), true,
			"THM", "Home")
	}
	started := step(start("", ""), events(enter("HENTRY"), ready("HENTRY")), harbour(1, 1))
	toBeacon := events(signal("harbour_exit"), exit("HENTRY"), enter("BENTRY"), ready("BENTRY"))
	saved := s.state("BEACN", "BENTRY", awaitingChoice,
		map[string]any{"TRPS": 7, "HTMP": 5, "HKEEP": 3, "BTMP": 4, "BKEEP": 2}, nil,
		map[string]int{"HENTRY": 3, "BENTRY": 2})
	s.scenarios = []scenarioJSON{
		{
			Note: "PRD §5.8.5, FR-EDIT-05 AC3, FR-VAR-02 AC3 and AC4: a jumper to another board is replaced by " +
				"its target: the node's on-exit, the connection's on-traverse, then the board entry, which " +
				"resets the board's resetOnEnter variables and no other, then the target's visit count and " +
				"on-enter; the jumper is never entered",
			Steps: []stepJSON{started,
				step(choose("TBC"), toBeacon, beacon(1, 1, 1)),
				step(choose("THM"), events(exit("BENTRY"), enter("HENTRY"), ready("HENTRY")), harbour(1, 2)),
				withState(step(choose("TBC"), toBeacon, beacon(1, 2, 2)), s.state("BEACN", "BENTRY", awaitingChoice,
					map[string]any{"TRPS": 2, "HTMP": 1, "HKEEP": 2, "BTMP": 1, "BKEEP": 2}, nil,
					map[string]int{"HENTRY": 2, "BENTRY": 2})),
			},
		},
		{
			Note: "PRD §5.8.5: a jumper to a node of its own board is no board entry, so that the board's " +
				"resetOnEnter variables keep their values",
			Steps: []stepJSON{started,
				step(choose("TSD"), events(signal("harbour_exit"), exit("HENTRY"), enter("HSD"), ready("HSD")),
					awaiting("HSD", "Side: temp 11.", true, "SDB", "")),
				step(in(callAdvance), events(exit("HSD"), enter("HENTRY"), ready("HENTRY")), harbour(12, 2)),
			},
		},
		{
			Note:  "PRD §5.8.5: start() at a jumper starts the flow at its target, as a board entry",
			Steps: []stepJSON{step(start("", nd("JBC")), events(enter("BENTRY"), ready("BENTRY")), beacon(1, 1, 0))},
		},
		{
			Note: "PRD §5.8.5: goto() of a jumper runs the current node's on-exit, then enters the jumper's " +
				"target as a board entry, though the target is of the current board",
			Steps: []stepJSON{started, step(gotoNode("", nd("JHM")), events(signal("harbour_exit"), exit("HENTRY"),
				enter("HENTRY"), ready("HENTRY")), harbour(1, 2))},
		},
		{
			Note: "PRD §5.8.5: start() of the current board is a board entry too, and runs no on-exit",
			Steps: []stepJSON{started,
				step(choose("TSD"), events(signal("harbour_exit"), exit("HENTRY"), enter("HSD"), ready("HSD")),
					awaiting("HSD", "Side: temp 11.", true, "SDB", "")),
				step(start(bd("HRB"), ""), events(enter("HENTRY"), ready("HENTRY")), harbour(1, 2)),
			},
		},
		{
			Note: "a choice of a jumper without a target, which only a draft has, is jumper_broken: the " +
				"connection's on-traverse does not run, and the flow ends at the node, a dead end, after its " +
				"on-exit",
			Steps: []stepJSON{started, withState(step(choose("TBRK"), events(fault(JumperBroken, nd("JBRK"), ""),
				signal("harbour_exit"), exit("HENTRY"), end(ReasonDeadEnd)),
				ended("HENTRY", "Harbour: temp 1, keep 1.")), s.state("HRB", "HENTRY", endedPhase,
				map[string]any{"HTMP": 1, "HKEEP": 1}, nil, map[string]int{"HENTRY": 1}))},
		},
		{
			Note: "a branch whose connection leads to a jumper without a target is jumper_broken once its on-enter " +
				"has run and it has picked the connection: the connection's on-traverse does not run, and the flow " +
				"ends at the branch, a dead end: its ready, then its on-exit, then the end",
			Steps: []stepJSON{started, withState(step(choose("TFRK"), events(signal("harbour_exit"), exit("HENTRY"),
				enter("FRK"), signal("fork_enter"), fault(JumperBroken, nd("JBRK"), ""), ready("FRK"),
				signal("fork_exit"), exit("FRK"), end(ReasonDeadEnd)), ended("FRK", "")),
				s.state("HRB", "FRK", endedPhase, map[string]any{"HTMP": 1, "HKEEP": 1}, nil,
					map[string]int{"HENTRY": 1, "FRK": 1}))},
		},
		{
			Note: "PRD §5.8.5: a branch that the flow would leave once it has passed through 100 branches in the " +
				"call, but whose connection leads to a jumper without a target, is jumper_broken alone, not " +
				"flow_loop: the destination is resolved first, and the flow does not leave the branch",
			Steps: []stepJSON{withState(step(start("", nd("RND")), laps, ended("RND", "")),
				s.state("HRB", "RND", endedPhase, map[string]any{"CNT": MaxPasses + 1}, nil,
					map[string]int{"RND": MaxPasses + 1}))},
		},
		{
			Note: "start() or goto() of a jumper without a target is jumper_broken, and moves the flow nowhere, " +
				"without the current node's on-exit",
			Steps: []stepJSON{
				step(start("", nd("JBRK")), events(fault(JumperBroken, nd("JBRK"), "")), notStarted),
				started,
				step(gotoNode("", nd("JBRK")), events(fault(JumperBroken, nd("JBRK"), "")), harbour(1, 1)),
			},
		},
		{
			Note: "PRD §5.8.5: reset() sets every value to the snapshot's and clears every visit count, then " +
				"starts the flow at the project's entry, without the current node's on-exit",
			Steps: []stepJSON{started, step(choose("TBC"), toBeacon, beacon(1, 1, 1)),
				withState(step(in(callReset), events(enter("HENTRY"), ready("HENTRY")), harbour(1, 1)),
					s.state("HRB", "HENTRY", awaitingChoice, map[string]any{"HTMP": 1, "HKEEP": 1}, nil,
						map[string]int{"HENTRY": 1})),
			},
		},
		{
			Note: "PRD §5.8.5: load_state() is no board entry: it sets the values and the cursor without the " +
				"current node's on-exit, or the cursor node's visit count or on-enter, and builds the cursor " +
				"node's choices again",
			Steps: []stepJSON{started,
				withState(loads(saved, events(), beacon(4, 2, 7), "", nil, nil, nil), saved),
				step(choose("THM"), events(exit("BENTRY"), enter("HENTRY"), ready("HENTRY")), harbour(1, 4)),
			},
		},
		{
			Note: "load_state() of a state whose flow ended leaves it ended, and a goto() after it does not run " +
				"the on-exit of the node that it ended at",
			Steps: []stepJSON{
				loads(s.state("HRB", "HENTRY", endedPhase, map[string]any{"HTMP": 2, "HKEEP": 2}, nil,
					map[string]int{"HENTRY": 2}), events(), ended("HENTRY", "Harbour: temp 2, keep 2."), "", nil, nil,
					nil),
				step(gotoNode(bd("BEACN"), ""), events(enter("BENTRY"), ready("BENTRY")), beacon(1, 1, 0)),
			},
		},
	}
	return s
}

// valuesSuite is of the numeric and string semantics of PRD §5.8.9 in
// scripts and texts: type coercion, division by zero, overflow, conversions,
// strings, their length's bound, format specifiers, the built-ins, and
// strict mode of a runtime error of an expression.
func valuesSuite() *suite {
	s := &suite{
		name: "values", code: "C4", project: "Values",
		variables: []fixtureVar{
			{id: "N1", key: "i", typ: value.Int, def: 0},
			{id: "F1", key: "f", typ: value.Float, def: 0.0},
			{id: "S1", key: "s", typ: value.String, def: ""},
			{id: "B1", key: "ok", typ: value.Bool, def: false},
			{id: "MAX", key: "big", typ: value.Int, def: 9007199254740991},
			{id: "R1", key: "r", typ: value.Float, def: 0.0},
			{id: "G1", key: "g", typ: value.Float, def: 0.0},
			{id: "H1", key: "h", typ: value.Float, def: 0.0},
		},
		boards: []fixtureBoard{{id: "MATH", slug: "calc", name: "Calc", entry: "CAST",
			nodes: []fixtureNode{
				{id: "CAST", typ: element, ending: true, text: "f={f} i={i} s={s} ok={ok}",
					onEnter: "f = 1\nf += 2\ni = to_int(f) + 1\ns = to_string(f) + \"/\" + to_string(i)\n" +
						"ok = i == 4 and f == 3"},
				{id: "DVZ", typ: element, ending: true, text: "i={i} f={f} r={r} ok={ok}",
					onEnter: "i = 7 / 0 + 5\nf = 1.0 / 0.0 + 0.5\nr = to_float(i % 0)\nok = true"},
				{id: "BEYND", typ: element, ending: true, text: "i={i} s={s} ok={ok} f={f}",
					onEnter: "i = big + 1\ns = to_string(4294967297 * 4294967296)\nok = to_int(1.0e300) == 0\n" +
						"i = -big - 1 + 5\nf = to_float(big) + 1.0"},
				{id: "PARSE", typ: element, ending: true, text: "i={i} f={f} ok={ok} s={s} r={r}",
					onEnter: `i = to_int("3abc")
f = to_float(" 3")
ok = to_float("1e400") == 0.0
s = to_string(round(-2.5)) + " " + to_string(to_int(-2.7)) + " " + to_string(to_float("9007199254740993"))
r = to_float("2.2250738585072011e-308")`},
				{id: "TEXT", typ: element, ending: true, text: "i={i} s={s} ok={ok}",
					onEnter: `i = len("😀é")
s = upper("ßa") + lower("İ") + trim("\u00A0x\t")
ok = "\uFFFF" < "😀" and "a" != "A" and contains("😀é", "é")`},
				{id: "JNR", typ: element, ending: true, text: "i={i} ok={ok} s=[{s}]",
					onEnter: "s = \"abcdefghijklmnop\"\ns = s + s\ns = s + s\ns = s + s\ns = s + s\ns = s + s\n" +
						"s = s + s\ns = s + s\ns = s + s\ni = len(s)\ns = s + \"!\"\nok = s == \"\""},
				{id: "FMT", typ: element, ending: true, text: "{f:2} {r} {i:2} {f:0} {g} {g:1} {h:2} {h}",
					onEnter: "f = 1.005\nr = 0.1 + 0.2\ni = 5\ng = 1000000000.0 * 1000000000000.0\nh = -0.001"},
				{id: "TRNC", typ: element, ending: true, text: "i={i} s={s} f={f}",
					onEnter: "i = -7 / 2\ns = to_string(-7 % 2)\nf = -7 / 2.0"},
				{id: "FNS", typ: element, ending: true, text: "f={f} i={i} ok={ok} s={s} r={r}",
					onEnter: "f = min(1, 2.5)\ni = clamp(5, 10, 0) + max(-2, -3) + abs(-7)\n" +
						"ok = contains(\"harbour\", \"bou\") and starts_with(\"harbour\", \"har\") and " +
						"ends_with(\"harbour\", \"our\")\n" +
						"s = to_string(floor(2.5)) + to_string(ceil(2.5)) + to_string(abs(-1.5))\n" +
						"r = clamp(0.5, 0, 1) + to_float(len(\"abc\"))"},
				{id: "STRCT", typ: element, text: "ok={ok}", onEnter: "i = 1 / 0\nok = true"},
				{id: "AFTER", typ: element, ending: true, text: "After."},
			},
			connections: []fixtureConnection{{id: "NXT", from: "STRCT", to: "AFTER"}}}},
		entry: [2]string{"MATH", "CAST"},
	}
	// endsAt returns the events of a start at the ending n, with the errors
	// of its on-enter between its enter and its ready.
	endsAt := func(n string, errors ...string) []eventJSON {
		es := events(enter(n))
		for _, code := range errors {
			es = append(es, fault(semantics.RuntimeError(code), nd(n), ExpressionOnEnter))
		}
		return append(es, ready(n), exit(n), end(ReasonEnding))
	}
	run := func(note, node, text string, errors ...string) scenarioJSON {
		return scenarioJSON{Note: note, Steps: []stepJSON{step(start("", nd(node)), endsAt(node, errors...),
			ended(node, text))}}
	}
	castText := "f=3.0 i=4 s=3.0/4 ok=true"
	strictAt := events(enter("STRCT"), fault(semantics.DivisionByZero, nd("STRCT"), ExpressionOnEnter),
		ready("STRCT"))
	atStrict := awaiting("STRCT", "ok=true", true, "NXT", "")
	s.scenarios = []scenarioJSON{
		{
			Note: "PRD §5.8.3: an int is widened where a float is read, and to_int, to_string, and == of an int " +
				"and a float convert and compare as the language types them",
			Steps: []stepJSON{withState(step(start("", ""), endsAt("CAST"), ended("CAST", castText)),
				s.state("MATH", "CAST", endedPhase, map[string]any{"F1": 3.0, "N1": 4, "S1": "3.0/4", "B1": true},
					nil, map[string]int{"CAST": 1}))},
		},
		run("PRD §5.8.3, §5.8.7: a division or a modulo by zero is division_by_zero, and yields its type's "+
			"zero value, which the expression and the script go on with", "DVZ", "i=5 f=0.5 r=0.0 ok=true",
			"division_by_zero", "division_by_zero", "division_by_zero"),
		run("PRD §5.8.9: an int beyond ±(2^53 − 1) is integer_overflow and yields 0, a product checked "+
			"before it multiplies, a float's conversion before it converts, and an int widens to a float "+
			"exactly", "BEYND", "i=5 s=0 ok=true f=9007199254740992.0",
			"integer_overflow", "integer_overflow", "integer_overflow", "integer_overflow"),
		run("PRD §5.8.9: to_int and to_float read their exact grammars, conversion_failed beyond them, "+
			"float_not_finite beyond a double, correctly rounded, and round rounds half away from zero",
			"PARSE", "i=0 f=0.0 ok=true s=-3 -2 9007199254740992.0 r=2.225073858507201e-308",
			"conversion_failed", "conversion_failed", "float_not_finite"),
		run("PRD §5.8.9: strings are code points, cased by simple mappings and trimmed of White_Space by the "+
			"pinned tables, and compared by code point", "TEXT", "i=2 s=ßAix ok=true"),
		run("PRD §5.8.9: a string of more than 4,096 characters is string_too_long and yields the empty "+
			"string", "JNR", "i=4096 ok=true s=[]", "string_too_long"),
		run("FR-TEXT-02, PRD §5.8.9: a text's value is shown as to_string writes it, and with a format "+
			"specifier's digits rounded half away from zero, in positional notation, without the sign of a "+
			"value that rounds to zero", "FMT", "1.01 0.30000000000000004 5.00 1 1e+21 "+
			"1000000000000000000000.0 0.00 -0.001"),
		run("PRD §5.8.9: an int's / truncates toward zero, and % takes the sign of the dividend", "TRNC",
			"i=-3 s=-1 f=-3.5"),
		run("PRD §5.8.4: min, max, abs, and clamp are of their arguments' widened type, clamp is "+
			"min(max(x, lo), hi), and floor, ceil, len, contains, starts_with, and ends_with", "FNS",
			"f=1.0 i=5 ok=true s=231.5 r=3.5"),
		{
			Note: "FR-GODOT-08 AC2: in non-strict mode, the flow goes on after a runtime error of an " +
				"expression with its documented fallback, the zero value",
			Steps: []stepJSON{
				step(start("", nd("STRCT")), strictAt, atStrict),
				step(in(callAdvance), events(exit("STRCT"), enter("AFTER"), ready("AFTER"), exit("AFTER"),
					end(ReasonEnding)), ended("AFTER", "After.")),
			},
		},
		{
			Note: "FR-GODOT-08 AC2: in strict mode, a runtime error of an expression halts the flow once its " +
				"call has run as in non-strict mode, until reset() clears the halt",
			Strict: true,
			Steps: []stepJSON{
				step(start("", nd("STRCT")), strictAt, halted(atStrict)),
				step(in(callAdvance), events(fault(FlowHalted, "", "")), halted(atStrict)),
				step(in(callReset), endsAt("CAST"), ended("CAST", castText)),
				step(gotoNode("", nd("STRCT")), strictAt, halted(atStrict)),
			},
		},
	}
	return s
}

// visitsSuite is of visited() and visits(), which the visit counts that
// every entry of a node increments, a connection of a node to itself and a
// start and a goto among them, give, and reset() clears.
func visitsSuite() *suite {
	hub, asked := nd("HVB"), nd("ASKED")
	s := &suite{
		name: "visits", code: "C5", project: "Visits",
		variables: []fixtureVar{{id: "V", key: "seen", typ: value.Int, def: 0}},
		boards: []fixtureBoard{{id: "MEET", slug: "meet", name: "Meeting", entry: "HVB",
			nodes: []fixtureNode{
				{id: "HVB", typ: element, text: "Visit {seen}.", onEnter: `seen = visits(node("` + hub + `"))`},
				{id: "ASKED", typ: element, text: "She tells you of the light."},
				{id: "AWAY", typ: element, ending: true, text: "You leave after {seen} visits."},
			},
			connections: []fixtureConnection{
				{id: "ASK", from: "HVB", to: "ASKED", label: "Ask", condition: `not visited(node("` + asked + `"))`},
				{id: "STAY", from: "HVB", to: "HVB", label: "Wait", condition: `visits(node("` + hub + `")) < 3`},
				{id: "DEPART", from: "HVB", to: "AWAY", label: "Leave"},
				{id: "RET", from: "ASKED", to: "HVB"},
			}}},
		entry: [2]string{"MEET", "HVB"},
	}
	visit := func(n int, choices ...string) viewJSON {
		return awaiting("HVB", fmt.Sprintf("Visit %d.", n), false, choices...)
	}
	all := []string{"ASK", "Ask", "STAY", "Wait", "DEPART", "Leave"}
	started := step(start("", ""), events(enter("HVB"), ready("HVB")), visit(1, all...))
	again := events(exit("HVB"), enter("HVB"), ready("HVB"))
	s.scenarios = []scenarioJSON{
		{
			Note: "PRD §5.8.4: visited() and visits() read the visit counts, which the flow's entry of a node " +
				"increments before its on-enter, though a connection of the node to itself is how it enters it",
			Steps: []stepJSON{started,
				step(choose("STAY"), again, visit(2, all...)),
				step(choose("STAY"), again, visit(3, "ASK", "Ask", "DEPART", "Leave")),
				step(choose("ASK"), events(exit("HVB"), enter("ASKED"), ready("ASKED")),
					awaiting("ASKED", "She tells you of the light.", true, "RET", "")),
				step(in(callAdvance), events(exit("ASKED"), enter("HVB"), ready("HVB")), visit(4, "DEPART", "Leave")),
				withState(step(choose("DEPART"), events(exit("HVB"), enter("AWAY"), ready("AWAY"), exit("AWAY"),
					end(ReasonEnding)), ended("AWAY", "You leave after 4 visits.")),
					s.state("MEET", "AWAY", endedPhase, map[string]any{"V": 4}, nil,
						map[string]int{"HVB": 4, "ASKED": 1, "AWAY": 1})),
			},
		},
		{
			Note: "start() and goto() count a visit of the node that they enter",
			Steps: []stepJSON{started,
				step(gotoNode("", hub), again, visit(2, all...)),
				step(start("", hub), events(enter("HVB"), ready("HVB")), visit(3, "ASK", "Ask", "DEPART", "Leave")),
			},
		},
		{
			Note: "reset() clears the visit counts that visited() and visits() read",
			Steps: []stepJSON{started,
				step(choose("ASK"), events(exit("HVB"), enter("ASKED"), ready("ASKED")),
					awaiting("ASKED", "She tells you of the light.", true, "RET", "")),
				step(in(callAdvance), events(exit("ASKED"), enter("HVB"), ready("HVB")),
					visit(2, "STAY", "Wait", "DEPART", "Leave")),
				step(in(callReset), events(enter("HVB"), ready("HVB")), visit(1, all...)),
			},
		},
	}
	return s
}

// in returns the input of a call without arguments.
func in(call string) inputJSON {
	return inputJSON{Call: call}
}

// savesSuite is of load_state of a state saved against another snapshot of
// the project, an earlier release, its draft, or with AllowCrossProject a
// snapshot of another project, whose entities have changed since, as PRD
// §8.5 says a runtime loads one: the values that it keeps, drops, defaults,
// and retypes, the visit counts that it drops, and the cursor that gives way
// to its board's entry or to the project's.
func savesSuite() *suite {
	s := &suite{
		name: "saves", code: "C6", project: "Saves",
		variables: []fixtureVar{
			{id: "CASH", key: "gold", typ: value.Int, def: 0},
			{id: "RATE", key: "rate", typ: value.Float, def: 0.5},
			{id: "RANK", key: "level", typ: value.Int, def: 1},
			{id: "NAME", key: "name", typ: value.String, def: "Ann"},
			{id: "FRESH", key: "fresh", typ: value.Bool, def: true},
			{id: "CTMP", key: "temp", typ: value.Int, def: 0, board: "CRYPT", reset: true},
		},
		types: []fixtureType{{id: "CHAR", key: "character", name: "Character", attributes: []fixtureAttribute{
			{id: "TRST", key: "trust", name: "Trust", typ: value.Int, def: 0, runtime: true},
			{id: "MD", key: "mood", name: "Mood", typ: value.Enum, def: "calm", runtime: true,
				options: []string{"calm", "wary"}},
			{id: "BND", key: "bond", name: "Bond", typ: value.Int, def: 0, runtime: true},
			{id: "TAG", key: "title", name: "Title", typ: value.String, def: ""},
		}}},
		components: []fixtureComponent{{id: "KEEPER", key: "keeper", name: "Keeper", typ: "CHAR",
			values: map[string]any{"TRST": 1, "MD": "wary", "BND": 2, "TAG": "Warden"}}},
		boards: []fixtureBoard{
			{id: "HAVEN", slug: "haven", name: "Haven", entry: "HSTART",
				nodes: []fixtureNode{
					{id: "HSTART", typ: element, text: "Gold {gold}, level {level}, name {name}."},
					{id: "GATE", typ: element, text: "A gate."},
					{id: "EXT", typ: element, ending: true, text: "Bye."},
					{id: "FRK", typ: branch,
						outputs: []fixtureOutput{{id: "FRKT", kind: published.OutputIf, condition: "true"}}},
					{id: "JCRY", typ: jumper, target: [2]string{"CRYPT", "CENTRY"}},
				},
				connections: []fixtureConnection{
					{id: "CGATE", from: "HSTART", to: "GATE", label: "Gate"},
					{id: "CEXT", from: "HSTART", to: "EXT", label: "Leave", condition: "fresh"},
					{id: "DWN", from: "GATE", to: "JCRY", label: "Down"},
					{id: "AGN", from: "EXT", to: "HSTART", label: "Again"},
					{id: "FRKC", from: "FRK", port: "FRKT", to: "HSTART"},
				}},
			{id: "CRYPT", slug: "crypt", name: "Crypt", entry: "CENTRY",
				nodes: []fixtureNode{
					{id: "CENTRY", typ: element, text: "Crypt: temp {temp}.", onEnter: "temp += 1"},
					{id: "CDEEP", typ: element, text: "Deep."},
					{id: "JHVN", typ: jumper, target: [2]string{"HAVEN", "HSTART"}},
				},
				connections: []fixtureConnection{
					{id: "DEEP", from: "CENTRY", to: "CDEEP", label: "Deeper"},
					{id: "ASCND", from: "CENTRY", to: "JHVN", label: "Up"},
					{id: "BACK", from: "CDEEP", to: "CENTRY", label: "Back"},
				}},
			{id: "ATTC", slug: "attic", name: "Attic",
				nodes: []fixtureNode{{id: "ANTE", typ: element, text: "Dust."}}},
		},
		entry: [2]string{"HAVEN", "HSTART"},
	}
	// earlier returns a state of every value of the snapshot, as s.state
	// does, saved against an earlier release of the project, 0.9.0.
	earlier := func(board, node, phase string, vars map[string]any, visits map[string]int) published.SaveState {
		st := s.state(board, node, phase, vars, nil, visits)
		st.SnapshotID, st.SnapshotVersion = mnemonicID(ids.Snapshot, "C6V09"), "0.9.0"
		return st
	}
	hall := func(gold, level int) viewJSON {
		return awaiting("HSTART", fmt.Sprintf("Gold %d, level %d, name Ann.", gold, level), false, "CGATE", "Gate",
			"CEXT", "Leave")
	}
	// atHall is a step of a load_state of the state that starts the flow at
	// HSTART, the entry node of its board and the project's, instead of at
	// its cursor, by the fallback.
	atHall := func(st published.SaveState, fallback string) stepJSON {
		return loads(st, events(enter("HSTART"), ready("HSTART")), hall(0, 1), fallback, nil, nil, nil)
	}
	// changed is a state saved against the earlier release, before the
	// snapshot deleted the variable DEAD, the component GHST, the attribute
	// ATRX, and the node NADA, added the variable FRESH and the attribute
	// BND, made the attribute TAG static, the variable NAME a string, and the
	// mood's option furious none, and in which RATE, now a float, was an
	// int, and RANK's 3 was read back by a game as 3.0.
	changed := published.SaveState{
		Attributes: map[string]published.AttributeValues{
			cm("KEEPER"): {at("TRST"): raw(3), at("MD"): raw("furious"), at("TAG"): raw("Warden"),
				at("ATRX"): raw(1)},
			cm("GHST"): {at("TRST"): raw(1)},
		},
		Cursor:    &published.Cursor{BoardID: bd("HAVEN"), NodeID: nd("HSTART"), Phase: awaitingChoice},
		ProjectID: mnemonicID(ids.Project, s.code), SchemaVersion: published.SchemaVersion,
		SnapshotID: mnemonicID(ids.Snapshot, "C6V09"), SnapshotVersion: "0.9.0", StateVersion: published.StateVersion,
		Variables: map[string]value.Value{vr("CASH"): raw(5), vr("RATE"): raw(2), vr("RANK"): value.FromJSON([]byte("3.0")),
			vr("NAME"): raw(7), vr("CTMP"): raw(4), vr("DEAD"): raw(true)},
		Visits: published.Visits{nd("HSTART"): 2, nd("NADA"): 1, nd("JCRY"): 1},
	}
	draft := s.state("HAVEN", "EXT", endedPhase, map[string]any{"CASH": 8}, nil, map[string]int{"EXT": 1})
	draft.SnapshotID, draft.SnapshotVersion = "", ""
	duplicate := s.state("HAVEN", "HSTART", awaitingChoice, map[string]any{"CASH": 6}, nil,
		map[string]int{"HSTART": 1})
	duplicate.ProjectID = mnemonicID(ids.Project, "C7")
	s.scenarios = []scenarioJSON{
		{
			Note: "PRD §8.5, FR-GODOT-07 AC1: a state saved against an earlier release keeps each value that " +
				"its declaration reads, an int for a float, which it converts, and 3.0 for an int among them, " +
				"which it does not report; drops the values of a variable, a component, and an attribute " +
				"definition deleted since, and of an attribute that is no longer runtime, and the visit counts of " +
				"a node deleted since and of a jumper; retypes a value that its declaration no longer reads, as " +
				"of a string variable that was a number, or of an enum's option removed since, which takes the " +
				"snapshot's value; defaults the values that it lacks; and builds the choices of its cursor's " +
				"node again from the values as they load",
			Steps: []stepJSON{withState(loads(changed, events(), hall(5, 3), "",
				[]string{vr("DEAD"), attr("GHST", "TRST"), attr("KEEPER", "ATRX"), attr("KEEPER", "TAG"),
					nd("JCRY"), nd("NADA")},
				[]string{vr("FRESH"), attr("KEEPER", "BND")},
				[]string{vr("NAME"), attr("KEEPER", "MD")}),
				s.state("HAVEN", "HSTART", awaitingChoice, map[string]any{"CASH": 5, "RATE": 2.0, "RANK": 3, "CTMP": 4},
					map[[2]string]any{{"KEEPER", "TRST"}: 3}, map[string]int{"HSTART": 2}))},
		},
		{
			Note: "PRD §8.5: a state whose cursor's node was deleted since starts the flow, once its values and " +
				"visit counts have loaded, at the entry node of its board, as a start there does: a board entry, " +
				"which resets the board's resetOnEnter variables, then the node's visit count and on-enter",
			Steps: []stepJSON{withState(loads(earlier("CRYPT", "NADA", awaitingChoice,
				map[string]any{"CASH": 4, "CTMP": 9}, map[string]int{"CENTRY": 1, "HSTART": 3}),
				events(enter("CENTRY"), ready("CENTRY")),
				awaiting("CENTRY", "Crypt: temp 1.", false, "DEEP", "Deeper", "ASCND", "Up"), FallbackBoard, nil,
				nil, nil),
				s.state("CRYPT", "CENTRY", awaitingChoice, map[string]any{"CASH": 4, "CTMP": 1}, nil,
					map[string]int{"CENTRY": 2, "HSTART": 3}))},
		},
		{
			Note: "PRD §8.5: a cursor where the flow can no longer rest gives way to the entry node of its board: " +
				"awaiting a choice at an ending, or at a branch, which the flow passes through, at a jumper, which " +
				"is never the current node, or at a node of another board",
			Steps: []stepJSON{
				atHall(earlier("HAVEN", "EXT", awaitingChoice, nil, nil), FallbackBoard),
				atHall(earlier("HAVEN", "FRK", awaitingChoice, nil, nil), FallbackBoard),
				atHall(earlier("HAVEN", "JCRY", endedPhase, nil, nil), FallbackBoard),
				withState(atHall(earlier("HAVEN", "CDEEP", awaitingChoice, nil, nil), FallbackBoard),
					s.state("HAVEN", "HSTART", awaitingChoice, nil, nil, map[string]int{"HSTART": 1})),
			},
		},
		{
			Note: "PRD §8.5: a cursor of a board deleted since, or of a board without an entry node, where the " +
				"flow can no longer rest, as at an element that no connection leaves, gives way to the project's " +
				"entry",
			Steps: []stepJSON{
				atHall(earlier("VANSH", "NADA", awaitingChoice, nil, nil), FallbackProject),
				atHall(earlier("ATTC", "ANTE", awaitingChoice, nil, nil), FallbackProject),
			},
		},
		{
			Note: "PRD §8.5: a state saved against the project's draft, which has no snapshotId, loads on a " +
				"release by the same rules, and its cursor, which ended at an ending that the snapshot still has, " +
				"loads ended there",
			Steps: []stepJSON{withState(loads(draft, events(), ended("EXT", "Bye."), "", nil, nil, nil),
				s.state("HAVEN", "EXT", endedPhase, map[string]any{"CASH": 8}, nil, map[string]int{"EXT": 1}))},
		},
		{
			Note: "PRD §8.5: with allowCrossProject set, a state saved against a snapshot of another project, " +
				"of the same entities' IDs, loads by the same rules",
			AllowCrossProject: true,
			Steps: []stepJSON{withState(loads(duplicate, events(), hall(6, 1), "", nil, nil, nil),
				s.state("HAVEN", "HSTART", awaitingChoice, map[string]any{"CASH": 6}, nil,
					map[string]int{"HSTART": 1}))},
		},
	}
	return s
}

// functionsSuite checks the host functions that a project declares and a game
// registers (FR-EXPR-05): their arguments, in order and widened, where the
// flow calls them, what they give, and the zero value and the runtime error
// of one that is not registered, or that gives no value of its type.
func functionsSuite() *suite {
	str := func(name string) published.Parameter { return published.Parameter{Name: name, Type: value.String} }
	s := &suite{
		name: "functions", code: "C7", project: "Functions",
		functions: []published.Function{
			{Name: "faction_standing", Description: "How well the player stands with the faction, times the factor.",
				Parameters: []published.Parameter{str("faction"), {Name: "factor", Type: value.Float}}, Pure: true,
				Returns: value.Float},
			{Name: "has_item", Description: "Whether the player carries the item.",
				Parameters: []published.Parameter{str("item")}, Pure: true, Returns: value.Bool},
			{Name: "open_chest", Description: "Opens the chest, and gives the gold in it.",
				Parameters: []published.Parameter{str("chest")}, Returns: value.Int},
			{Name: "play_sound", Parameters: []published.Parameter{str("sound"), {Name: "loud", Type: value.Bool}},
				Returns: value.Bool},
			{Name: "player_name", Parameters: []published.Parameter{}, Pure: true, Returns: value.String},
			{Name: "unused", Parameters: []published.Parameter{}, Pure: true, Returns: value.Bool},
		},
		variables: []fixtureVar{
			{id: "G1", key: "gold", typ: value.Int, def: 2},
			{id: "H1", key: "standing", typ: value.Float, def: 0.5},
			{id: "W1", key: "who", typ: value.String, def: "nobody"},
		},
		boards: []fixtureBoard{{id: "HARB", slug: "harbour", name: "Harbour", entry: "QAY",
			nodes: []fixtureNode{
				{id: "QAY", typ: element, text: "gold={gold}"},
				{id: "GATE", typ: branch, outputs: []fixtureOutput{
					{id: "KEY", kind: published.OutputIf, condition: `gold > 5 and has_item("key") or has_item("pick")`},
					{id: "ESE", kind: published.OutputElse}}},
				{id: "HAK", typ: element, ending: true, text: "gold={gold} standing={standing} who={who}",
					onEnter: "gold += open_chest(\"cellar\")\nplay_sound(\"chest\", gold > 2)\nwho = player_name()\n" +
						"standing = faction_standing(\"guild\", gold) + 1"},
				{id: "NEST", typ: element, ending: true, text: "gold={gold} who={who}",
					onEnter: "gold = open_chest(to_string(1 / 0)) + open_chest(player_name())\n" +
						"who = player_name() + \"!\""},
				{id: "SHVT", typ: element, ending: true, text: "Shut."},
			},
			connections: []fixtureConnection{
				{id: "BRN", from: "QAY", to: "HAK", label: "Light the lantern", condition: `has_item("lantern")`},
				{id: "RPE", from: "QAY", to: "NEST", label: "Throw the rope",
					condition: `gold > 5 and has_item("rope")`},
				{id: "GTE", from: "QAY", to: "GATE", label: "Try the gate"},
				{id: "YES", from: "GATE", port: "KEY", to: "HAK"},
				{id: "NAY", from: "GATE", port: "ESE", to: "SHVT"},
			}}},
		entry: [2]string{"HARB", "QAY"},
	}
	unregistered := func(id, expression string) eventJSON {
		return fault(expr.FunctionUnregistered, id, expression)
	}
	invalid := fault(expr.FunctionResultInvalid, nd("HAK"), ExpressionOnEnter)
	all := []string{"BRN", "Light the lantern", "GTE", "Try the gate"}
	atQuay, without := awaiting("QAY", "gold=2", false, all...), awaiting("QAY", "gold=2", false, all[2:]...)
	arrives := events(enter("QAY"), ready("QAY"))
	ends := func(n string, errors ...eventJSON) []eventJSON {
		return append(append(events(enter(n)), errors...), ready(n), exit(n), end(ReasonEnding))
	}
	lantern := called("has_item", "lantern")
	s.scenarios = []scenarioJSON{
		{
			Note: "PRD FR-EXPR-05: a condition calls the function that the game registered, whose value it reads, " +
				"where the evaluation reaches it, as and and or stop before it",
			Steps: []stepJSON{
				step(register("has_item", true), events(), notStarted),
				calling(step(start("", ""), arrives, atQuay), lantern),
				step(register("has_item", false), events(), atQuay),
				calling(step(start("", ""), arrives, without), lantern),
				step(setVariable("G1", 6), events(), awaiting("QAY", "gold=6", false, all[2:]...)),
				calling(step(start("", ""), arrives, awaiting("QAY", "gold=6", false, all[2:]...)), lantern,
					called("has_item", "rope")),
				calling(step(choose("GTE"), append(events(exit("QAY"), enter("GATE"), exit("GATE")), ends("SHVT")...),
					ended("SHVT", "Shut.")), called("has_item", "key"), called("has_item", "pick")),
			},
		},
		{
			Note: "PRD FR-EXPR-05 AC1: a condition's call of a function that the game did not register is " +
				"function_unregistered, and gives false, which the flow goes on with",
			Steps: []stepJSON{
				step(start("", ""), events(enter("QAY"), unregistered(cn("BRN"), ExpressionCondition), ready("QAY")),
					without),
				step(choose("GTE"), append(events(exit("QAY"), enter("GATE"),
					unregistered(bo("KEY"), ExpressionCondition), exit("GATE")), ends("SHVT")...),
					ended("SHVT", "Shut.")),
			},
		},
		{
			Note: "PRD FR-EXPR-05: a script calls the functions in the order of its statements, each with its " +
				"arguments' values, an int widened for a float, and reads what they give, but for a statement's, " +
				"which it drops, though it gives nothing",
			Steps: []stepJSON{
				step(register("open_chest", 3), events(), notStarted),
				step(register("play_sound"), events(), notStarted),
				step(register("player_name", "Zoë 😀"), events(), notStarted),
				step(register("faction_standing", 2), events(), notStarted),
				calling(withState(step(start("", nd("HAK")), ends("HAK"), ended("HAK", "gold=5 standing=3.0 who=Zoë 😀")),
					s.state("HARB", "HAK", endedPhase, map[string]any{"G1": 5, "H1": 3.0, "W1": "Zoë 😀"}, nil,
						map[string]int{"HAK": 1})),
					called("open_chest", "cellar"), called("play_sound", "chest", true), called("player_name"),
					called("faction_standing", "guild", 5.0)),
			},
		},
		{
			Note: "PRD FR-EXPR-05 AC1: a script's call of a function that the game did not register is " +
				"function_unregistered, a statement's too, and gives its declared type's zero value",
			Steps: []stepJSON{
				step(start("", nd("HAK")), ends("HAK", unregistered(nd("HAK"), ExpressionOnEnter),
					unregistered(nd("HAK"), ExpressionOnEnter), unregistered(nd("HAK"), ExpressionOnEnter),
					unregistered(nd("HAK"), ExpressionOnEnter)), ended("HAK", "gold=2 standing=1.0 who=")),
			},
		},
		{
			Note: "PRD FR-EXPR-05: a function that gives no value of its declared type is function_result_invalid, " +
				"and gives the type's zero value, but for a statement's, whose value is dropped",
			Steps: []stepJSON{
				step(register("open_chest", "3"), events(), notStarted),
				step(register("play_sound", "loud"), events(), notStarted),
				step(register("player_name"), events(), notStarted),
				step(register("faction_standing", true), events(), notStarted),
				calling(step(start("", nd("HAK")), ends("HAK", invalid, invalid, invalid),
					ended("HAK", "gold=2 standing=1.0 who=")),
					called("open_chest", "cellar"), called("play_sound", "chest", false), called("player_name"),
					called("faction_standing", "guild", 2.0)),
			},
		},
		{
			Note: "PRD §8.4.2: a whole float is an int function's value, and one that is not whole, or is beyond " +
				"±(2^53 − 1), is function_result_invalid",
			Steps: []stepJSON{
				step(register("play_sound"), events(), notStarted),
				step(register("player_name", ""), events(), notStarted),
				step(register("faction_standing", 0.25), events(), notStarted),
				step(register("open_chest", 40.0), events(), notStarted),
				calling(step(start("", nd("HAK")), ends("HAK"), ended("HAK", "gold=42 standing=1.25 who=")),
					called("open_chest", "cellar"), called("play_sound", "chest", true), called("player_name"),
					called("faction_standing", "guild", 42.0)),
				step(register("open_chest", 2.5), events(), ended("HAK", "gold=42 standing=1.25 who=")),
				calling(step(gotoNode("", nd("HAK")), ends("HAK", invalid),
					ended("HAK", "gold=42 standing=1.25 who=")), called("open_chest", "cellar"),
					called("play_sound", "chest", true), called("player_name"),
					called("faction_standing", "guild", 42.0)),
				step(register("open_chest", 1e300), events(), ended("HAK", "gold=42 standing=1.25 who=")),
				calling(step(gotoNode("", nd("HAK")), ends("HAK", invalid),
					ended("HAK", "gold=42 standing=1.25 who=")), called("open_chest", "cellar"),
					called("play_sound", "chest", true), called("player_name"),
					called("faction_standing", "guild", 42.0)),
			},
		},
		{
			Note: "PRD FR-EXPR-05, §5.8.7: a function's argument is evaluated before it is called, its runtime " +
				"error reported first, and may be another function's value",
			Steps: []stepJSON{
				step(register("player_name", "Ann"), events(), notStarted),
				step(register("open_chest", 4), events(), notStarted),
				calling(step(start("", nd("NEST")), ends("NEST", fault(semantics.DivisionByZero, nd("NEST"),
					ExpressionOnEnter)), ended("NEST", "gold=8 who=Ann!")), called("open_chest", "0"),
					called("player_name"), called("open_chest", "Ann"), called("player_name")),
			},
		},
		{
			Note: "PRD FR-EXPR-05: what the game registered stays registered as the flow is reset and a state is " +
				"loaded, which holds none of it, and a load reads the current node's conditions with it",
			Steps: []stepJSON{
				step(register("has_item", true), events(), notStarted),
				step(register("nowhere_declared", 1), events(), notStarted),
				calling(withState(step(start("", ""), arrives, atQuay),
					s.state("HARB", "QAY", awaitingChoice, nil, nil, map[string]int{"QAY": 1})), lantern),
				calling(step(in(callReset), arrives, atQuay), lantern),
				calling(loads(s.state("HARB", "QAY", awaitingChoice, map[string]any{"G1": 9}, nil,
					map[string]int{"QAY": 4}), events(), awaiting("QAY", "gold=9", false, "BRN", "Light the lantern",
					"RPE", "Throw the rope", "GTE", "Try the gate"), "", nil, nil, nil), lantern,
					called("has_item", "rope")),
			},
		},
		{
			Note: "FR-GODOT-08 AC2, PRD FR-EXPR-05: in strict mode, a call of a function that the game did not " +
				"register halts the flow once its call has run as in non-strict mode",
			Strict: true,
			Steps: []stepJSON{
				step(start("", ""), events(enter("QAY"), unregistered(cn("BRN"), ExpressionCondition), ready("QAY")),
					halted(without)),
				step(choose("GTE"), events(fault(FlowHalted, "", "")), halted(without)),
				step(register("has_item", true), events(), halted(without)),
				calling(step(in(callReset), arrives, atQuay), lantern),
			},
		},
	}
	return s
}
