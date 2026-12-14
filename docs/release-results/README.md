# Device results

What the reference devices showed, one file for each minor release, as `0.1.md`. [Releasing Storycreep](../release-checklist.md#1-check-the-reference-devices) says how to make each check.

A file has two sections. **Devices** has a row for each device that a check is made on: its model, its software, as the versions of its system and its browser, and the commit whose image, or, on the phone, whose Godot project, it ran. **Results** has a row for each check, in the order of the first file's:

| Column | What it holds |
| --- | --- |
| Check | The requirement, or the check's name. |
| Device | The device that the check is for, as **Devices** names it. |
| Measured | What the device showed, as `41 fps, p95 27 ms`, or, of a check by hand, who made it and when. |
| Result | `pass`, `fail`, or `open` for a check not made yet. |

The release workflow refuses a release unless every check of its minor version is there and is a `pass`, on the device that the check is for, whose row of **Devices** is filled in (`server/internal/release`, `DeviceChecks`).
