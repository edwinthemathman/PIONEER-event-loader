# pidif script

# Step 1: Build geometry
geometry-build baseline_geometry.json || exit 1

# Step 2: Run Geant4 simulation
G4Pioneer pidif.mac || exit 1

# Step 3: Detector Response and Reconstruction
gaudirun.py pidif.py
exit $?