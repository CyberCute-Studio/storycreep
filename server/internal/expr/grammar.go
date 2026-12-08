package expr

// Grammar is the grammar that Parse reads a source by, in EBNF, as PRD
// §5.8.2 gives it, which TestGrammarPRD holds this to, and as the expression
// language's reference shows it (Reference). The parser is written by hand
// rather than generated from it: the corpus of the parser's cases,
// schema/expr-corpus/syntax.json, holds the two to each other.
const Grammar = `script          = { terminator | statement terminator } [ statement ] ;
terminator      = ";" | NEWLINE ;                  (* a line break that ends a statement, §5.8.1 *)
statement       = assignment | call_statement ;
assignment      = lvalue assign_op expression ;
assign_op       = "=" | "+=" | "-=" | "*=" | "/=" | "%=" ;
lvalue          = qualified_name ;
call_statement  = call ;

condition       = expression ;                     (* must be pure and of type bool *)

expression      = or_expr ;
or_expr         = and_expr { ( "||" | "or" ) and_expr } ;
and_expr        = equality { ( "&&" | "and" ) equality } ;
equality        = comparison { ( "==" | "!=" ) comparison } ;
comparison      = additive { ( "<" | "<=" | ">" | ">=" ) additive } ;
additive        = multiplicative { ( "+" | "-" ) multiplicative } ;
multiplicative  = unary { ( "*" | "/" | "%" ) unary } ;
unary           = [ "!" | "not" | "-" ] primary ;
primary         = literal | node_ref | call | qualified_name | "(" expression ")" ;
call            = IDENT "(" [ expression { "," expression } ] ")" ;
node_ref        = "node" "(" STRING ")" ;          (* the STRING holds a node's ID *)
qualified_name  = IDENT [ "." IDENT ] | "cmp" "." IDENT "." IDENT
                | ( "global" | "board" ) "." IDENT ;   (* see resolution *)
literal         = INT | FLOAT | STRING | "true" | "false" ;
`
