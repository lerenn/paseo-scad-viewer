SCAD Viewer adds a 3D model viewer for OpenSCAD files. It shows a `.scad` file as a model you can orbit, pan and zoom, and it redraws the model when you or an agent change the file.

Two ways to open it: choose SCAD from the + menu of a workspace to list the `.scad` files and open one, or open a `.scad` file from the file explorer.

The toolbar has two modes. Preview is fast: it asks OpenSCAD for the evaluated model tree and draws the shapes directly, without merging them into one mesh, much like F5 in OpenSCAD. Render computes one merged solid, like F6, which is slower on large models. Customizer variables with a choice list, such as `part = "lid"; // [lid, side]`, appear as pickers in the toolbar. A progress bar and the elapsed time show while OpenSCAD works, and finished results are cached on disk.

If OpenSCAD is installed on the daemon machine (`openscad` on PATH, or the Flathub app), the plugin uses it. Otherwise OpenSCAD runs inside the panel as WebAssembly, so nothing needs to be installed and the model compiles locally in the app. The panel checks the file about once a second. It also follows `include <...>` and `use <...>` files, and the data files that the model imports, so a change in any of them redraws the model. Warnings and `echo` output from OpenSCAD appear over the model, and errors are shown in place of it.

The viewer requires Paseo 0.18.0 or later. The viewer is bundled, so it works offline. It runs in the Paseo desktop app and in the web app. On mobile the panel shows a short notice.

Choose Draw to freeze the view and mark it in eight colors. Share to conversation saves the view and marks as a private PNG in the daemon’s temporary directory and inserts the absolute path into an existing conversation without sending a message. The agent needs access to that directory. Screenshots remain until you or the system remove them.

The plugin reads model files inside the workspace folder on the daemon machine. It leaves source files unchanged. Paths outside the workspace, including through symbolic links, are refused, and each model reads at most 100 files and 20 MB.

Known limits: Preview does not draw `minkowski`, `offset`, `rotate_extrude`, `text`, `import` or twisted extrusions; the overlay lists any it skipped, and Render shows them. Libraries are found in `lib`, `libraries` or `build/lib` next to the file or in a parent folder. OpenSCAD's bundled libraries (for example MCAD) and fonts are not available, so models that include them do not render. The built-in WebAssembly engine is slower and can run out of memory on large models.
