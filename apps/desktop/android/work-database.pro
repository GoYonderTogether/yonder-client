# Room 2.5 instantiates WorkManager's generated database by reflection during app startup.
-keep class androidx.work.impl.WorkDatabase_Impl {
    public <init>();
}
