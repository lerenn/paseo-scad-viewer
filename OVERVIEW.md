SCAD Viewer adds a 3D model viewer for OpenSCAD files. It shows a `.scad` file as a model you can orbit, pan and zoom, and it redraws the model when you or an agent change the file.

Two ways to open it: choose SCAD from the + menu of a workspace to list the `.scad` files and open one, or open a `.scad` file from the file explorer.

OpenSCAD runs inside the panel as WebAssembly, so you do not need OpenSCAD installed and nothing is sent to a server. The panel checks the file about once a second. It also follows `include <...>` and `use <...>` files, and the data files that the model imports, so a change in any of them redraws the model. Warnings and `echo` output from OpenSCAD appear over the model, and errors are shown in place of it.

Requirements: Paseo 0.13.0 or later. The viewer is bundled, so it works offline. It runs in the Paseo desktop app and in the web app. On mobile the panel shows a short notice.

What it reads: only files inside the workspace folder, on the machine that runs the Paseo daemon. It never writes files. Paths outside the workspace, including through symbolic links, are refused, and each model reads at most 100 files and 20 MB.

Known limits: OpenSCAD's bundled libraries (for example MCAD) and fonts are not available, so models that include them do not render. Large models can take several seconds to compile.
