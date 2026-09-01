# pienu script

# Step 1: Build geometry
geometry-build baseline_geometry.json || exit 1

# Step 2: Run Geant4 simulation
G4Pioneer pienu.mac || exit 1

# Step 3: Detector response & reconstrution
gaudirun.py pienu.py
exit $?