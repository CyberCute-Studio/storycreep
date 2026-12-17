<?xml version="1.0" encoding="UTF-8"?>
<!--
  The Schematron rules of the Atom Syndication Format's schema, RFC 4287's
  Appendix B, which the appendix writes as annotations of its RELAX NG
  patterns atomFeed and atomEntry: their contexts, tests, and messages, in
  their order, in the appendix's namespace of Schematron. Each rule is a
  pattern of its own, named, as libxml2's Schematron needs, so that each
  rule of an entry runs on every entry. rfc4287.rng is the rest of the
  schema (atom.ts, PRD FR-PUB-09 AC1).

  Source: https://www.rfc-editor.org/rfc/rfc4287, Appendix B.
  Copyright (C) The Internet Society (2005). RFC 4287 is subject to the
  rights, licenses and restrictions contained in BCP 78.
-->
<schema xmlns="http://www.ascc.net/xml/schematron">
  <ns prefix="atom" uri="http://www.w3.org/2005/Atom"/>
  <pattern name="atom:feed has an atom:author">
    <rule context="atom:feed">
      <assert test="atom:author or not(atom:entry[not(atom:author)])">An atom:feed must have an atom:author unless all of its atom:entry children have an atom:author.</assert>
    </rule>
  </pattern>
  <pattern name="atom:entry has an alternate link or a content">
    <rule context="atom:entry">
      <assert test="atom:link[@rel='alternate'] or atom:link[not(@rel)] or atom:content">An atom:entry must have at least one atom:link element with a rel attribute of 'alternate' or an atom:content.</assert>
    </rule>
  </pattern>
  <pattern name="atom:entry has an atom:author">
    <rule context="atom:entry">
      <assert test="atom:author or ../atom:author or atom:source/atom:author">An atom:entry must have an atom:author if its feed does not.</assert>
    </rule>
  </pattern>
</schema>
