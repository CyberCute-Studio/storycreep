---
title: Two-factor authentication
description: How to protect a Storycreep account with an authenticator app and recovery codes, how a workspace requires two-factor authentication of its members, and what to do when you lose your phone.
section: start
order: 40
---

With two-factor authentication, signing in to your account needs a code from an authenticator app on your phone as well as your password, so that someone who learns your password still cannot sign in. Any app that shows time-based codes works, such as 2FAS, Aegis, Google Authenticator, Microsoft Authenticator, or a password manager that keeps such codes.

## Set it up

1. In the app's header, choose **Account**, and then **Security**.
2. Choose **Set up two-factor authentication**. The page shows a QR code and the same key as text.
3. Scan the QR code with your authenticator app, or type the key into it. The app then shows a code of 6 digits, which changes every 30 seconds.
4. Enter that code and your current password, and choose **Turn on**. A code that the app no longer shows, or a setup that began more than an hour ago, is refused: start again for a new key.

Once it is on, every other session of your account is signed out, and the page shows your 10 **recovery codes**, such as `7K2M-QX4P-9TRV-HD3W`. Each of them signs you in once in place of the app's code, if you lose your phone. Keep them somewhere safe, apart from your phone, as in a password manager or on paper: they are shown only this once. Then choose **I have saved them**.

To move to a new phone, choose **Use another authenticator app** and set it up again: the old app's codes stop working, and you get new recovery codes too.

## Sign in

After your email address and password, the sign-in page asks for a **Code**: enter the one that your authenticator app shows now, or one of your recovery codes, with or without its hyphens. Each code signs in once. Until a code is accepted, the sign-in counts as a failed one, and so does each wrong code: after 10 failed sign-ins in a row your address is locked for a while, as it is for wrong passwords. After 5 wrong codes, or 5 minutes, the sign-in ends, and you sign in again with your password.

## Recovery codes

The **Security** page says how many of your recovery codes are left. **Make new recovery codes**, with your password, replaces all of them, used or not, and shows the new ones once.

## Turn it off

**Turn off two-factor authentication**, with your password, removes your authenticator app and your recovery codes, after which your password alone signs you in. A workspace that requires two-factor authentication then keeps you out of its projects until you set it up again.

## If you lose your phone and your recovery codes

Ask an administrator of the instance, who can turn your two-factor authentication off from the instance-admin area, as [Instance administration](/docs/instance-administration) says, once they are sure that it is you. You then sign in with your password, and set it up again.

## Require it of a workspace's members

A workspace's owners and admins can require two-factor authentication of every member: in the workspace's settings, tick **Require two-factor authentication of every member** and choose **Save**. You need it on your own account first.

From then on, a member without it, whatever their role, an owner too, sees only that the workspace requires it, with **Set up two-factor authentication**, which leads to their account's **Security** page and back. They see none of its projects, members, or settings until they set it up, and their API tokens of the workspace, such as the Godot addon's, are refused meanwhile with `two_factor_required`, which they work again with once it is on. The playtest links that they made do not work meanwhile either.
